import { LIMITS } from "@app/types";
import { isPlatformAdmin } from "@app/utils/roles";
import { DAY, MINUTE } from "@app/utils/time";

/**
 * Session rules decided from the session and user alone. Nothing here imports Better Auth,
 * so the API suite tests them although it replaces Better Auth with a stand-in.
 */

/** `getSession` never reads `banned`, so this makes a ban hold on every request. No `banExpires` means permanent. */
export function bannedNow(user: unknown): boolean {
  const account = user as { banned?: boolean | null; banExpires?: Date | string | null };
  if (!account.banned) return false;
  if (!account.banExpires) return true;
  return new Date(account.banExpires).getTime() > Date.now();
}

/**
 * Caps on a session's life, counted from `createdAt`, since Better Auth's refresh moves `expiresAt` with no ceiling.
 * Without them a cookie kept in use, a stolen one included, would live for ever.
 * A guest's session has no lifetime cap: a guest cannot sign in again, so its account would be lost.
 */
export const IMPERSONATION_MAX = LIMITS.impersonationMinutes * MINUTE;
export const SESSION_MAX = LIMITS.sessionMaxDays * DAY;

export type SessionBound = "impersonation" | "lifetime";

export function sessionExpired(
  session: {
    impersonatedBy?: unknown;
    createdAt?: unknown;
  },
  user?: unknown,
): SessionBound | null {
  const bound: SessionBound = session.impersonatedBy ? "impersonation" : "lifetime";
  if (bound === "lifetime" && (user as { isAnonymous?: unknown } | undefined)?.isAnonymous === true)
    return null;
  // Fail closed: a `createdAt` that is not a readable `Date` counts as expired.
  const started = session.createdAt instanceof Date ? session.createdAt.getTime() : null;
  if (started === null || !Number.isFinite(started)) return bound;
  const max = bound === "impersonation" ? IMPERSONATION_MAX : SESSION_MAX;
  return Date.now() - started > max ? bound : null;
}

/**
 * An impersonation is the person's session, so banning or demoting the operator leaves it alone.
 * This check ends it instead.
 */
export function mayStillImpersonate(
  operator: { role?: string | null; banned?: boolean | null; banExpires?: Date | null } | null,
): boolean {
  return operator !== null && isPlatformAdmin(operator.role) && !bannedNow(operator);
}

/**
 * An allow-list, so an endpoint a Better Auth upgrade adds stays closed until listed.
 * It excludes the person's own account, and anything that grants access, since that would outlive the impersonation.
 */
export const IMPERSONATION_PATHS: ReadonlySet<string> = new Set([
  "/get-session",
  "/sign-out",
  "/admin/stop-impersonating",
  "/organization/list",
  "/organization/set-active",
  "/organization/get-full-organization",
  "/organization/get-invitation",
  "/organization/list-user-invitations",
  "/organization/cancel-invitation",
  "/organization/remove-member",
]);

export function allowedWhileImpersonating(path: string): boolean {
  return IMPERSONATION_PATHS.has(path);
}
