import type { AuditAction, AuditMetadataByAction, AuditTargetType } from "@app/types";
import { DEFAULT_ROLE } from "@app/types/modules/auth/enums";
import { tryGetCurrentAuthEndpointContext } from "@better-auth/core/context";
import type { OrganizationOptions } from "better-auth/plugins";
import { grantAccess } from "../../db/tenant";
import { type AuditEntry, type PersonActor, personActor, recordAuditSafely } from "../audit";
import {
  type PlatformEvent,
  type PlatformEventFields,
  recordPlatformEvent,
} from "./platform-events";

/**
 * Audit entries for what Better Auth does to an organization.
 *
 * Uses `organizationHooks`, not `databaseHooks`, which never fire for the plugin's own writes.
 * `/organization/leave` and the admin actions have no hook, so `createAuditRecorder` reads their answers.
 * Entries are best-effort: Better Auth has already committed, so there is no transaction to join.
 * An organization's deletion is a platform event, since its audit entries go with it.
 */

// After hooks run for failed endpoints too.
function failed(returned: unknown): boolean {
  if (!returned || typeof returned !== "object") return true;
  const shape = returned as { name?: unknown; statusCode?: unknown };
  return shape.name === "APIError" || typeof shape.statusCode === "number";
}

function readString(source: unknown, key: string): string | undefined {
  if (!source || typeof source !== "object") return undefined;
  const value = (source as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function readObject(source: unknown, key: string): unknown {
  if (!source || typeof source !== "object") return undefined;
  return (source as Record<string, unknown>)[key];
}

/** Resolves who acted on a path no plugin hook covers, at the cost of one session read. */
export type ResolveActor = (headers: Headers) => Promise<PersonActor | null>;

function entry<A extends AuditAction>(
  organizationId: string | undefined,
  action: A,
  actor: AuditEntry["actor"],
  targetType: AuditTargetType,
  targetId: string | undefined,
  metadata: AuditMetadataByAction[A],
): AuditEntry | null {
  if (!organizationId) return null;
  return {
    grant: grantAccess(organizationId, "better-auth-change"),
    action,
    actor,
    targetType,
    targetId: targetId ?? null,
    metadata,
  };
}

type OrganizationHooks = NonNullable<OrganizationOptions["organizationHooks"]>;

/** Read from the endpoint's context: the user a hook is handed is the one acted on, not always the actor. */
function currentActor(): PersonActor | null {
  const session = tryGetCurrentAuthEndpointContext()?.context.session;
  if (!session) return null;
  const impersonatedBy: unknown = session.session.impersonatedBy;
  return personActor(session.user, typeof impersonatedBy === "string" ? impersonatedBy : null);
}

async function record(audited: AuditEntry | null): Promise<void> {
  if (audited) await recordAuditSafely(audited);
}

/** `./config.ts` wraps `afterCreateInvitation`, recording it only once the email is sent. */
export const auditedOrganizationHooks = {
  async afterCreateOrganization({ organization }) {
    await record(
      entry(
        organization.id,
        "organization.created",
        currentActor(),
        "organization",
        organization.id,
        {
          name: organization.name,
        },
      ),
    );
  },
  async afterCreateInvitation({ invitation }) {
    await record(
      entry(
        invitation.organizationId,
        "member.invited",
        currentActor(),
        "invitation",
        invitation.id,
        {
          email: invitation.email,
          role: invitation.role ?? DEFAULT_ROLE,
        },
      ),
    );
  },
  async afterCancelInvitation({ invitation }) {
    await record(
      entry(
        invitation.organizationId,
        "member.invitation_cancelled",
        currentActor(),
        "invitation",
        invitation.id,
        { email: invitation.email },
      ),
    );
  },
  async afterAcceptInvitation({ member }) {
    await record(
      entry(member.organizationId, "member.joined", currentActor(), "member", member.id, {
        role: member.role,
      }),
    );
  },
  async afterRemoveMember({ member }) {
    await record(
      entry(member.organizationId, "member.removed", currentActor(), "member", member.id, {
        role: member.role,
      }),
    );
  },
  async afterUpdateMemberRole({ member, previousRole }) {
    await record(
      entry(member.organizationId, "member.role_changed", currentActor(), "member", member.id, {
        from: previousRole,
        to: member.role,
      }),
    );
  },
} satisfies Pick<
  OrganizationHooks,
  | "afterCreateOrganization"
  | "afterCreateInvitation"
  | "afterCancelInvitation"
  | "afterAcceptInvitation"
  | "afterRemoveMember"
  | "afterUpdateMemberRole"
>;

export interface AfterHookContext {
  path: string;
  body?: unknown;
  headers?: Headers;
  context: object;
}

/** Records what an endpoint with no plugin hook did. */
export function createAuditRecorder(resolveActor: ResolveActor) {
  return async (ctx: AfterHookContext): Promise<void> => {
    // Cheapest check first: most traffic is `/get-session`, which must not pay for a session read.
    const platformEvent = PLATFORM_EVENTS[ctx.path];
    if (!platformEvent && !AUDITED_PATHS.has(ctx.path)) return;

    const returned = (ctx.context as { returned?: unknown }).returned;
    if (failed(returned)) return;

    const actor = await resolveActor(ctx.headers ?? new Headers());

    if (platformEvent) {
      recordPlatformEvent(platformEvent, platformFields(ctx, returned, actor));
      if (!AUDITED_PATHS.has(ctx.path)) return;
    }

    await record(buildEntry(ctx.path, returned, actor));
  };
}

/**
 * The stop deletes the impersonation session before the `after` hook runs, so the `before` hook
 * keeps its user here, keyed on the context object both hooks share.
 */
const impersonatedUntilNow = new WeakMap<object, string>();

export function captureImpersonationBeforeStop(
  ctx: { path: string; context: object },
  current: { user: { id: string }; session: object } | null,
): void {
  if (ctx.path !== "/admin/stop-impersonating" || !current) return;
  if (readString(current.session, "impersonatedBy")) {
    impersonatedUntilNow.set(ctx.context, current.user.id);
  }
}

// Better Auth stores several roles comma-joined.
function roleIn(source: unknown): string | undefined {
  const role = readObject(source, "role");
  if (typeof role === "string") return role;
  if (Array.isArray(role)) return role.join(",");
  return undefined;
}

function platformFields(
  ctx: AfterHookContext,
  returned: unknown,
  actor: PersonActor | null,
): PlatformEventFields {
  if (ctx.path === "/admin/stop-impersonating") {
    // The session that named both is gone. The answer's user is the operator, signed back in.
    const operator = readObject(returned, "user");
    return {
      actorId: readString(operator, "id") ?? null,
      targetId: impersonatedUntilNow.get(ctx.context) ?? null,
    };
  }

  const role = roleIn(ctx.body);
  const detail: PlatformEventFields["detail"] = role ? { role } : undefined;

  return {
    actorId: actor?.id ?? null,
    targetId: readString(ctx.body, "userId") ?? null,
    ...(detail ? { detail } : {}),
  };
}

// Platform events, not audit entries: they belong to no organization, and `audit_log` requires one.
const PLATFORM_EVENTS: Record<string, PlatformEvent> = {
  "/admin/set-role": "platform.role_set",
  "/admin/ban-user": "platform.user_banned",
  "/admin/unban-user": "platform.user_unbanned",
  "/admin/remove-user": "platform.user_removed",
  "/admin/impersonate-user": "platform.impersonation_started",
  "/admin/stop-impersonating": "platform.impersonation_stopped",
};

// Audited here because the plugin has no hook for them.
const AUDITED_PATHS = new Set(["/organization/leave"]);

function buildEntry(
  path: string,
  returned: unknown,
  actor: AuditEntry["actor"],
): AuditEntry | null {
  switch (path) {
    case "/organization/leave":
      return entry(
        readString(returned, "organizationId"),
        "member.removed",
        actor,
        "member",
        readString(returned, "id"),
        { role: readString(returned, "role") ?? DEFAULT_ROLE },
      );

    default:
      return null;
  }
}
