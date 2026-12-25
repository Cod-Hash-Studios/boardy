import { PLATFORM_ADMIN_ROLE } from "@app/types/modules/auth/enums";
import { hasRole } from "@app/utils/roles";
import { env } from "../../config/env";
import { type Executor, withTransaction } from "../../db/tenant";
import { recordPlatformEvent } from "./platform-events";
import { bannedNow } from "./policies";
import {
  type AccountStanding,
  findAccount,
  lockPlatformAdmins,
  setAccountStanding,
} from "./queries";
import { authRefusal } from "./refusal";

/**
 * The platform always keeps one active admin, someone to undo what an admin did.
 * The count locks every admin's account, so two admins acting on each other count one after the other.
 * The caller must write its change in the same transaction, after the count.
 */
export async function refuseLosingLastAdmin(targetId: string, tx: Executor): Promise<void> {
  const admins = await lockPlatformAdmins(tx);
  if (!admins.some((admin) => admin.id === targetId)) return;
  if (!admins.some((admin) => admin.id !== targetId && !bannedNow(admin)))
    throw authRefusal("FORBIDDEN", "The platform keeps one admin who is not suspended");
}

/** Written under the admins' locks before Better Auth writes it, so a concurrent count sees it. */
export async function takeAdminAway(targetId: string, change: AccountStanding): Promise<void> {
  await withTransaction(async (tx) => {
    await refuseLosingLastAdmin(targetId, tx);
    await setAccountStanding(targetId, change, tx);
  });
}

/**
 * An account whose proven address `ADMIN_EMAILS` names is an admin, whenever it was made: an address
 * added to the list after its account existed is read at that account's next sign-in, which the
 * creation hook alone never saw. Only ever a promotion: an address taken out of the list demotes
 * no one, as a role is a person's act (`/admin/set-role`).
 */
export async function promoteConfiguredAdmin(userId: string): Promise<void> {
  const account = await findAccount(userId);
  if (!account?.emailVerified || hasRole(account.role, PLATFORM_ADMIN_ROLE)) return;
  if (!env.ADMIN_EMAILS.includes(account.email.toLowerCase())) return;
  await setAccountStanding(userId, { role: PLATFORM_ADMIN_ROLE });
  recordPlatformEvent("platform.role_set", {
    actorId: null,
    targetId: userId,
    detail: { role: PLATFORM_ADMIN_ROLE, by: "ADMIN_EMAILS" },
  });
}
