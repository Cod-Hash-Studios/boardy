import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { clientAddressOf } from "../../common/client-ip";
import { reportError } from "../../common/observability";
import { withTransaction } from "../../db/tenant";
import { personActor } from "../audit";
import { forgetDevicesOfSessions, forgetOrganizationFor } from "../notifications";
import { createAuditRecorder } from "./audit-hook";
import { emailChangeLink, withQueryParam } from "./email-change";
import { recordSecurityEvent, type SecurityEventFields } from "./platform-events";
import { deleteSession } from "./queries";
import { refusalCode } from "./refusal";

/** What Better Auth's hooks record of an `/api/auth/*` request: security events, refusals and the audit trail. */

/** The part of `auth.api.getSession()`'s answer the hooks use. */
export interface HookSession {
  user: { id: string; name: string; email: string; emailVerified: boolean; role?: string | null };
  session: {
    id: string;
    createdAt?: unknown;
    impersonatedBy?: string | null;
    activeOrganizationId?: string | null;
  };
}

export type ReadSession = (headers: Headers) => Promise<HookSession | null>;

/** Takes `readSession` rather than importing `auth`, because `auth` is built from these hooks. */
export function createAfterHook(readSession: ReadSession) {
  const recordAuditEntries = createAuditRecorder(async (headers) => {
    const session = await readSession(headers);
    const user = session?.user;
    if (!user) return null;
    // Set on an impersonation session, so the entry names the operator too.
    const impersonatedBy = session?.session.impersonatedBy;
    return personActor(user, impersonatedBy);
  });
  return createAuthMiddleware(async (ctx) => {
    recordSecurityEvents(ctx);
    await recordAuditEntries(ctx);
    await forgetFormerOrganization(ctx);
    markConfirmedEmailChange(ctx);
  });
}

/**
 * Sign-ins replace the browser's previous session (ASVS 5.0, 7.2.4). An impersonation
 * and a guest's link are not here: both keep the session they had.
 */
const SIGN_IN_PATHS = new Set([
  "/sign-in/email-otp",
  "/sign-in/social",
  "/callback/:id",
  "/desktop/token",
]);

/**
 * Mounted last. Run earlier, its deletion would make the `anonymous` plugin's hook
 * clear the new session's cookie as well.
 */
export function replacedSessionPlugin(readSession: ReadSession): BetterAuthPlugin {
  return {
    id: "replaced-session",
    hooks: {
      after: [
        {
          matcher: (ctx) => SIGN_IN_PATHS.has(ctx.path ?? ""),
          handler: createAuthMiddleware((ctx) => endReplacedSession(ctx, readSession)),
        },
      ],
    },
  };
}

/**
 * Deletes the session the browser held before the sign-in, with its device, so a shared browser
 * keeps no one else's session. Best-effort: the sign-in has committed, so a failure is only reported.
 */
async function endReplacedSession(
  ctx: {
    path: string;
    headers?: Headers;
    context: { newSession?: { session: { id: string } } | null };
  },
  readSession: ReadSession,
): Promise<void> {
  const created = ctx.context.newSession?.session.id;
  if (!created || !ctx.headers || !SIGN_IN_PATHS.has(ctx.path)) return;
  try {
    const replaced = (await readSession(ctx.headers))?.session.id;
    if (!replaced || replaced === created) return;
    // The device first: the session's deletion would null the device's link and leave it unfound.
    await withTransaction(async () => {
      await forgetDevicesOfSessions([replaced]);
      await deleteSession(replaced);
    });
  } catch (error) {
    reportError("a session a sign-in replaced was not ended", error, { path: ctx.path });
  }
}

/**
 * Deletes a former member's notifications of that organization. Best-effort:
 * the inbox's join on `member` hides them anyway.
 */
async function forgetFormerOrganization(ctx: { path: string; context: object }): Promise<void> {
  if (ctx.path !== "/organization/remove-member" && ctx.path !== "/organization/leave") return;
  const returned = (ctx.context as { returned?: unknown }).returned as
    | {
        member?: { userId?: unknown; organizationId?: unknown };
        userId?: unknown;
        organizationId?: unknown;
      }
    | undefined;
  const removed = ctx.path === "/organization/remove-member" ? returned?.member : returned;
  if (typeof removed?.userId === "string" && typeof removed.organizationId === "string")
    await forgetOrganizationFor(removed.userId, removed.organizationId);
}

/**
 * Both links of an address change return to the same `callbackURL`. The first is marked
 * `emailChange=confirmed`, so the page says the new address must still be proven.
 */
function markConfirmedEmailChange(ctx: {
  path: string;
  query?: Record<string, unknown>;
  context: object;
  redirect: (url: string) => Error;
}): void {
  if (ctx.path !== "/verify-email") return;
  if (emailChangeLink(ctx.query?.token)?.step !== "confirmation") return;
  const returned = (ctx.context as { returned?: unknown }).returned as
    | { statusCode?: unknown; headers?: unknown }
    | undefined;
  const location =
    returned?.statusCode === 302 && returned.headers instanceof Headers
      ? returned.headers.get("location")
      : null;
  // A failed link carries Better Auth's `error` and stays as it is.
  if (!location || new URL(location, "http://link.invalid").searchParams.has("error")) return;
  throw ctx.redirect(withQueryParam(location, "emailChange", "confirmed"));
}

// Read by the `before` hook, since a sign-out has deleted the session before the `after` hook runs.
const requestAccounts = new WeakMap<Request, string>();

export function rememberAccount(request: Request, userId: string): void {
  requestAccounts.set(request, userId);
}

export interface HookRequest {
  path: string;
  request?: Request;
  headers?: Headers;
}

function securityFields(ctx: HookRequest, userId?: string | null): SecurityEventFields {
  return {
    userId: userId ?? (ctx.request ? (requestAccounts.get(ctx.request) ?? null) : null),
    clientAddress: clientAddressOf(ctx.headers),
    path: ctx.path,
  };
}

export function recordRefusal(ctx: HookRequest, error: unknown): void {
  const code = refusalCode(error);
  if (!code) return;
  recordSecurityEvent(code === "RATE_LIMITED" ? "auth.throttled" : "auth.refused", {
    ...securityFields(ctx),
    code,
  });
}

/** An address change and a deletion are recorded by their own callbacks, which run only once done. */
function recordSecurityEvents(
  ctx: HookRequest & {
    params?: Record<string, unknown>;
    body?: Record<string, unknown>;
    context: { returned?: unknown; newSession?: { user: { id: string } } | null };
  },
): void {
  const returned = ctx.context.returned;
  if (refusalCode(returned)) {
    recordRefusal(ctx, returned);
    return;
  }
  const failure =
    returned instanceof APIError && returned.statusCode >= 400
      ? String((returned.body as { code?: unknown } | undefined)?.code ?? returned.status)
      : null;
  const signedIn = ctx.context.newSession?.user.id ?? null;
  switch (ctx.path) {
    case "/sign-in/email-otp":
      if (failure) {
        recordSecurityEvent(
          failure === "TOO_MANY_ATTEMPTS" ? "auth.code_exhausted" : "auth.sign_in_failed",
          { ...securityFields(ctx), code: failure, method: "email-otp" },
        );
      } else if (signedIn) {
        recordSecurityEvent("auth.signed_in", {
          ...securityFields(ctx, signedIn),
          method: "email-otp",
        });
      }
      return;
    case "/callback/:id": {
      const method = typeof ctx.params?.id === "string" ? ctx.params.id : undefined;
      if (signedIn) {
        recordSecurityEvent("auth.signed_in", { ...securityFields(ctx, signedIn), method });
        return;
      }
      // A failed provider sign-in is a redirect carrying Better Auth's `error`.
      const location =
        returned instanceof APIError ? new Headers(returned.headers).get("location") : null;
      const error = location
        ? new URL(location, "http://link.invalid").searchParams.get("error")
        : null;
      if (error || failure) {
        recordSecurityEvent("auth.sign_in_failed", {
          ...securityFields(ctx),
          code: error ?? failure ?? undefined,
          method,
        });
      }
      return;
    }
    case "/sign-in/anonymous":
      if (signedIn) recordSecurityEvent("auth.anonymous_created", securityFields(ctx, signedIn));
      return;
    case "/sign-in/social": {
      // A posted ID token signs in at once; a redirect's start signs in no one.
      const method = typeof ctx.body?.provider === "string" ? ctx.body.provider : undefined;
      if (signedIn)
        recordSecurityEvent("auth.signed_in", { ...securityFields(ctx, signedIn), method });
      else if (failure && ctx.body?.idToken !== undefined)
        recordSecurityEvent("auth.sign_in_failed", {
          ...securityFields(ctx),
          code: failure,
          method,
        });
      return;
    }
    case "/desktop/token":
      // A refusal is recorded above, by its code.
      if (signedIn)
        recordSecurityEvent("auth.signed_in", {
          ...securityFields(ctx, signedIn),
          method: "desktop",
        });
      return;
    case "/sign-out":
      if (!failure) recordSecurityEvent("auth.signed_out", securityFields(ctx));
      return;
    case "/change-email":
      if (!failure) recordSecurityEvent("auth.email_change_requested", securityFields(ctx));
      return;
  }
}
