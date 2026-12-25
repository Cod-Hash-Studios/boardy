import { bannedNow, mayStillImpersonate, sessionExpired } from "./policies";
import { deleteSession, findAccount } from "./queries";

/**
 * Whether a found session may still act, shared by `/api/v1/*` and `/api/auth/*`.
 * Better Auth checks none of it: `getSession` ignores `banned`, and its refresh extends a session past our caps.
 */

export const SESSION_REFUSALS = ["UNAUTHORIZED", "ACCOUNT_BANNED"] as const;

export interface SessionRefusal {
  code: (typeof SESSION_REFUSALS)[number];
  message: string;
  /** Deleted with the refusal: nothing of the session remains to act as. */
  ended?: true;
}

interface FoundSession {
  session: { id: string; createdAt?: unknown; impersonatedBy?: string | null };
  user: unknown;
}

/**
 * A session past its lifetime is also deleted. An expired impersonation is only refused,
 * so the operator can still stop it and get their own session back.
 */
export async function refusalOf(found: FoundSession): Promise<SessionRefusal | null> {
  const bound = sessionExpired(found.session, found.user);
  if (bound === "impersonation") {
    return { code: "UNAUTHORIZED", message: "Impersonation session expired" };
  }
  if (bound === "lifetime") {
    await deleteSession(found.session.id);
    return { code: "UNAUTHORIZED", message: "Session expired", ended: true };
  }
  if (bannedNow(found.user)) return { code: "ACCOUNT_BANNED", message: "Account suspended" };
  const operatorId = found.session.impersonatedBy;
  if (operatorId && !mayStillImpersonate(await findAccount(operatorId))) {
    return { code: "UNAUTHORIZED", message: "Impersonation ended" };
  }
  return null;
}
