import { emailSchema, LIMITS, LOCALES, SESSION_REFRESH_HEADER, SLUG } from "@app/types";
import {
  GUEST_ROLE,
  MEMBER_ROLES,
  PLATFORM_ADMIN_ROLE,
  USER_ROLES,
} from "@app/types/modules/auth/enums";
import { hasRole, isPlatformAdmin, parseRoles } from "@app/utils/roles";
import { SECOND, secondsOf } from "@app/utils/time";
import { createAuthMiddleware, setShouldSkipSessionRefresh } from "better-auth/api";
import { admin } from "better-auth/plugins";
import { env } from "../../config/env";
import { grantAccess } from "../../db/tenant";
import {
  type DeletedOrganization,
  expireStaleInvitations,
  isOrganizationMember,
  pendingInvitationsTo,
  roleInNamed,
} from "../organizations";
import { captureImpersonationBeforeStop } from "./audit-hook";
import { checkBounds, malformedId } from "./bounds";
import { emailChangeLink, withQueryParam } from "./email-change";
import { CLOSED_BY_HOOK, GUEST_ORGANIZATION_PATHS } from "./endpoints";
import {
  FOREIGN_ROW_PATHS,
  namedOrganizations,
  refuseForeignOrganization,
  refuseForeignRows,
} from "./foreign-rows";
import { guardGuest } from "./guest";
import { resendInvitation } from "./invitation-resend";
import { deleteOrganizationOnRequest, type OrganizationDeleter } from "./organization-deletion";
import { takeAdminAway } from "./platform-admins";
import { allowedWhileImpersonating, IMPERSONATION_MAX } from "./policies";
import { findAccount } from "./queries";
import { authRefusal, refusalRedirect } from "./refusal";
import { noteReplacedInvitations } from "./replaced-invitations";
import {
  type HookSession,
  type ReadSession,
  recordRefusal,
  rememberAccount,
} from "./request-events";
import { openReviewDoor } from "./review-account";
import { carriesSessionCookie, dropSessionCookie } from "./session-cookie";
import { refusalOf } from "./standing";
import {
  limitAuthRequest,
  limitCodeAttempts,
  limitCodesSent,
  limitInvitations,
  limitOrganizationsCreated,
} from "./throttles";

/**
 * Better Auth's `before` hook: the input checks Better Auth lacks, the request budget,
 * the session's standing and the guards on foreign rows and platform admins.
 */

// `nullable` mirrors the column. A name cannot be blanked, since every list and audit entry shows it.
const PROFILE_BOUNDS = {
  name: { max: LIMITS.personName, min: LIMITS.personNameMin },
  image: { max: LIMITS.imageUrl, url: true, nullable: true },
  locale: { max: 5, pattern: new RegExp(`^(${LOCALES.join("|")})$`) },
};

const ORGANIZATION_BOUNDS = {
  name: { max: LIMITS.organizationName, min: LIMITS.organizationNameMin },
  slug: { max: LIMITS.organizationSlug, pattern: SLUG },
  logo: { max: LIMITS.imageUrl, url: true, nullable: true },
};

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * The paths that sign a person in. A session cookie naming no session is dropped from their
 * request: Better Auth's `getSession`, run on it by a plugin's hook (the `anonymous` plugin's,
 * on every `/sign-in*` and `/callback*`), would clear the new session's cookie with the dead one.
 */
const STARTS_SESSION = new Set([
  "/sign-in/email-otp",
  "/sign-in/social",
  "/callback/:id",
  "/sign-in/anonymous",
  "/desktop/token",
]);

/** Where a person signs in from, signed out: a session its lifetime just ended counts as none. */
const SIGN_IN_FLOW = new Set([...STARTS_SESSION, "/email-otp/send-verification-otp"]);

/**
 * Every refusal is recorded on its way out. It takes `readSession` rather than
 * importing `auth`, because `auth` is built from these hooks.
 */
export function createBeforeHook(readSession: ReadSession) {
  return createAuthMiddleware(async (ctx) => {
    try {
      return await guardRequest(ctx, readSession);
    } catch (error) {
      recordRefusal(ctx, error);
      throw error;
    }
  });
}

async function guardRequest(ctx: HookContext, readSession: ReadSession): Promise<unknown> {
  const body = ctx.body as Record<string, unknown> | undefined;

  // The closed endpoints `disabledPaths` cannot match.
  if (CLOSED_BY_HOOK.includes(ctx.path)) {
    throw authRefusal("NOT_FOUND", "Not Found");
  }

  // In-process `auth.api.*` calls have no `ctx.request`: no client to charge, no cookie to check.
  // The `readSession` below re-enters this hook that way, which bounds the recursion.
  let current: HookSession | null = null;
  if (ctx.request) {
    // The web's server-side render cannot set a renewed cookie, so it asks for no refresh.
    if (ctx.headers?.get(SESSION_REFRESH_HEADER) === "off") {
      await setShouldSkipSessionRefresh(true);
    }

    // Read before the budget, so a signed-in account spends its own. Only a cookie signed here costs a read.
    if (ctx.headers && carriesSessionCookie(ctx.headers)) {
      current = await readSession(ctx.headers);
      if (current) rememberAccount(ctx.request, current.user.id);
    }
    await limitAuthRequest(ctx.path, ctx.headers, current?.user.id ?? null);

    // `/api/auth/*` skips `./middleware.ts`, so the session's standing is checked here too.
    const operatorId = current?.session.impersonatedBy;
    // Ending an impersonation always passes: it is how the operator gets their own session back.
    const ending = Boolean(operatorId) && ctx.path === "/admin/stop-impersonating";
    if (current && !ending) {
      const refusal = await refusalOf(current);
      if (refusal?.ended && SIGN_IN_FLOW.has(ctx.path)) current = null;
      else if (refusal) throw authRefusal(refusal.code, refusal.message);
      if (operatorId && !allowedWhileImpersonating(ctx.path)) {
        throw authRefusal("FORBIDDEN", "Not while impersonating");
      }
    }

    // In place, so every hook after this one reads the request without it.
    if (
      !current &&
      STARTS_SESSION.has(ctx.path) &&
      ctx.headers &&
      carriesSessionCookie(ctx.headers)
    ) {
      dropSessionCookie(ctx.headers);
    }
  }

  if (current) await keepGuestsOut(ctx, current);

  const answered = await guardGuest(ctx, current);
  if (answered !== undefined) return answered;

  if (ctx.path === "/verify-email") refuseForeignEmailChange(ctx, current);

  // With an unproven address, Better Auth would skip the confirmation and mail the new address at once.
  if (ctx.path === "/change-email" && current && current.user.emailVerified !== true) {
    throw authRefusal(
      "EMAIL_NOT_VERIFIED",
      "Prove the address held first: sign in with a code sent to it",
    );
  }

  const badId = malformedId(body, ctx.query);
  if (badId) throw invalidInput(`Invalid ${badId}`);

  if (ctx.path.startsWith("/organization/")) {
    await refuseForeignOrganization({
      path: ctx.path,
      body,
      query: ctx.query as Record<string, unknown> | undefined,
      session: ctx.request ? current : await readSession(ctx.headers ?? new Headers()),
    });
  }

  if (FOREIGN_ROW_PATHS.has(ctx.path)) {
    await refuseForeignRows({
      path: ctx.path,
      body,
      session: ctx.request ? current : await readSession(ctx.headers ?? new Headers()),
    });
  }

  // Before the admin guard, which writes the role it is sent.
  const roleSet = ROLE_PATHS[ctx.path];
  if (roleSet && parseRoles(body?.role, roleSet) === null) {
    throw invalidInput("Invalid role");
  }

  if (
    ctx.path === "/admin/set-role" ||
    ctx.path === "/admin/ban-user" ||
    ctx.path === "/admin/remove-user"
  ) {
    await guardAdminRole(
      ctx.path,
      body,
      ctx.request ? current : await readSession(ctx.headers ?? new Headers()),
    );
  }

  if (ctx.path === "/email-otp/send-verification-otp") {
    // Sign-in only: another type would reach the closed flows.
    if (body?.type !== "sign-in") throw invalidInput("Invalid type");
    await limitCodesSent(emailOf(body));
  }

  // The only endpoint that verifies a code.
  if (ctx.path === "/sign-in/email-otp") {
    await limitCodeAttempts(emailOf(body));
    // After the throttles.
    await openReviewDoor(ctx);
  }

  // Captured now, since the session is gone once the endpoint ran. After the budget, so this read costs the caller.
  if (ctx.path === "/admin/stop-impersonating") {
    captureImpersonationBeforeStop(
      ctx,
      ctx.request ? current : await readSession(ctx.headers ?? new Headers()),
    );
  }

  // The name's one writer is `PATCH /api/v1/me`, which checks its revision. A sign-up's name stays Better Auth's.
  if (ctx.path === "/update-user" && body?.name !== undefined) {
    throw invalidInput("The name changes through PATCH /api/v1/me, against its revision");
  }

  if (ctx.path === "/sign-in/email-otp" || ctx.path === "/update-user") {
    const violation = checkBounds(body, PROFILE_BOUNDS);
    if (violation) throw invalidInput(`Invalid ${violation.field}: ${violation.reason}`);
  }

  if (ctx.path === "/organization/create") {
    const violation = checkBounds(body, ORGANIZATION_BOUNDS);
    if (violation) throw invalidInput(`Invalid ${violation.field}: ${violation.reason}`);
    // After the bounds, so a typo costs no creation. An in-process call (the review account's) is ours.
    if (current) await limitOrganizationsCreated(current.user.id);
  }

  if (ctx.path === "/organization/invite-member") {
    // `ctx.context.session` is always null in a `before` hook.
    const session = ctx.request ? current : await readSession(ctx.headers ?? new Headers());
    // Better Auth's resend mails after the answer and records nothing: ours answers it (`./invitation-resend.ts`).
    if (body?.resend === true) return ctx.json(await resendInvitation(session, body, ctx.headers));
    // Counted only for a member of the target organization, so no one spends another's quota by naming its id.
    const actor = session?.user;
    const organizationId =
      (typeof body?.organizationId === "string" ? body.organizationId : undefined) ??
      session?.session.activeOrganizationId;
    if (actor && organizationId && (await isOrganizationMember(actor.id, organizationId))) {
      await limitInvitations({
        organizationId,
        inviterId: actor.id,
        headers: ctx.request ? (ctx.headers ?? null) : null,
        email: typeof body?.email === "string" ? body.email.toLowerCase() : null,
      });
      // Expired invitations no cleanup has marked yet must stop counting as pending.
      if (typeof body?.email === "string") {
        const grant = grantAccess(organizationId, "better-auth-inviter");
        await expireStaleInvitations(grant, body.email);
        // Read before Better Auth cancels them: put back if the new one's email is refused.
        noteReplacedInvitations(await pendingInvitationsTo(grant, body.email));
      }
    }
  }

  // Answered here, never by Better Auth's handler, which deletes all the organization owns in one statement.
  if (ctx.path === "/organization/delete") {
    const session: OrganizationDeleter = ctx.request
      ? current
      : await readSession(ctx.headers ?? new Headers());
    const deleted: DeletedOrganization = await deleteOrganizationOnRequest(session, body);
    return ctx.json(deleted);
  }
  return undefined;
}

/**
 * The last link of an address change works only in a browser signed into that account.
 * With no session, Better Auth would sign the link's recipient into the asker's account (login CSRF).
 * An untrusted `callbackURL` gets a 401, since the endpoint's own origin check runs after this hook.
 */
function refuseForeignEmailChange(
  ctx: {
    query?: Record<string, unknown>;
    context: {
      isTrustedOrigin: (url: string, settings?: { allowRelativePaths: boolean }) => boolean;
    };
    redirect: (url: string) => Error;
  },
  current: { user: { email: string } } | null,
): void {
  const link = emailChangeLink(ctx.query?.token);
  if (link?.step !== "verification") return;
  if (current && current.user.email.toLowerCase() === link.email.toLowerCase()) return;
  const callbackURL = ctx.query?.callbackURL;
  if (
    typeof callbackURL === "string" &&
    ctx.context.isTrustedOrigin(callbackURL, { allowRelativePaths: true })
  ) {
    throw refusalRedirect(
      ctx.redirect(withQueryParam(callbackURL, "error", "UNAUTHORIZED")),
      "UNAUTHORIZED",
    );
  }
  throw authRefusal("UNAUTHORIZED", "Sign in to the account this link changes, then open it again");
}

/**
 * A guest's organization endpoints are only those of `GUEST_ORGANIZATION_PATHS`; the rest do not exist for
 * them. Every organization a request names counts, by id or by slug (Better Auth reads a slug before an
 * id), else the active one, which Better Auth falls back to.
 */
async function keepGuestsOut(ctx: HookContext, current: HookSession): Promise<void> {
  if (!ctx.path.startsWith("/organization/") || GUEST_ORGANIZATION_PATHS.has(ctx.path)) return;
  const active = (current.session as { activeOrganizationId?: string | null }).activeOrganizationId;
  const sent = namedOrganizations(
    ctx.body as Record<string, unknown> | undefined,
    ctx.query as Record<string, unknown> | undefined,
  );
  const named = sent.length > 0 ? sent : active ? [{ id: active }] : [];
  for (const organization of named) {
    const role = await roleInNamed(current.user.id, organization);
    if (role !== null && hasRole(role, GUEST_ROLE)) throw authRefusal("NOT_FOUND", "Not Found");
  }
}

export const adminPlugin = admin({
  defaultRole: "user",
  adminRoles: ["admin"],
  impersonationSessionDuration: secondsOf(IMPERSONATION_MAX),
});

// Spelled exactly: Better Auth trims a role to check it but stores the string it was sent.
const ROLE_PATHS: Record<string, readonly string[] | undefined> = {
  // `guest` is given by a share alone (`access`), never through these two. `owner` passes here for
  // Better Auth's own refusal, a 403: an owner is promoted, never invited.
  "/organization/invite-member": MEMBER_ROLES,
  "/organization/update-member-role": MEMBER_ROLES,
  "/admin/set-role": USER_ROLES,
};

/**
 * Refuses what the admin plugin allows but should not: demoting oneself, touching an
 * `ADMIN_EMAILS` account, or leaving no active admin (`./platform-admins.ts`).
 * Only for platform admins: refusing others first would reveal which accounts the environment names.
 */
async function guardAdminRole(
  path: "/admin/set-role" | "/admin/ban-user" | "/admin/remove-user",
  body: Record<string, unknown> | undefined,
  current: { user: { id: string; role?: string | null } } | null,
): Promise<void> {
  if (!current || !isPlatformAdmin(current.user.role)) return;
  // The write below commits before Better Auth validates, so check the endpoint's own schema first.
  const schema = ADMIN_BODIES[path];
  if (schema && !schema.safeParse(body).success) return;
  const userId = typeof body?.userId === "string" ? body.userId : null;
  if (!userId) return;
  const roles = parseRoles(body?.role, USER_ROLES) ?? [];
  const demotes = path === "/admin/set-role" && !roles.includes(PLATFORM_ADMIN_ROLE);
  if (demotes && userId === current.user.id) {
    throw authRefusal("FORBIDDEN", "You cannot demote yourself");
  }
  if (path === "/admin/set-role" && !demotes) return;
  const target = await findAccount(userId);
  if (target && env.ADMIN_EMAILS.includes(target.email.toLowerCase())) {
    throw authRefusal(
      "ADMIN_BY_CONFIGURATION",
      "This account is an admin through ADMIN_EMAILS: take its address out of the environment first",
    );
  }
  // Better Auth refuses an account that is not there, and acting on oneself.
  if (!target || userId === current.user.id || path === "/admin/remove-user") return;
  await takeAdminAway(
    userId,
    demotes
      ? { role: roles.join(",") }
      : {
          banned: true,
          // Matches what Better Auth writes next, since no `defaultBanExpiresIn` is set.
          banExpires:
            typeof body?.banExpiresIn === "number"
              ? new Date(Date.now() + body.banExpiresIn * SECOND)
              : null,
        },
  );
}

const ADMIN_BODIES: Partial<
  Record<string, { safeParse: (value: unknown) => { success: boolean } }>
> = {
  "/admin/set-role": adminPlugin.endpoints.setRole.options.body,
  "/admin/ban-user": adminPlugin.endpoints.banUser.options.body,
};

/** The API's validation code, since the web maps codes, never Better Auth's messages. */
function invalidInput(message: string) {
  return authRefusal("VALIDATION_ERROR", message);
}

/** Trimmed and lowercased, as Better Auth keys a sign-in code. */
function emailOf(body: Record<string, unknown> | undefined): string {
  const parsed = emailSchema.safeParse(body?.email);
  if (!parsed.success || parsed.data.length > 254) {
    throw invalidInput("Invalid email");
  }
  return parsed.data;
}
