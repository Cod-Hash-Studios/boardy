import { log } from "../../common/logger";
import { env } from "../../config/env";
import { afterCommit, withTransaction } from "../../db/tenant";
import { scrubAuditPersonalData } from "../audit";
import {
  accountDeletionImpact,
  eraseInvitationsTo,
  leaveEveryOrganization,
} from "../organizations";
import { accountErasedHook } from "./account-erased";
import { enqueueAnalyticsErasure } from "./analytics-erasure";
import { deleteOrganizationsAs } from "./organization-deletion";
import { refuseLosingLastAdmin } from "./platform-admins";
import { deleteUserRow } from "./queries";
import { authRefusal } from "./refusal";

/** Used wherever an account's address is written: its creation and every kind of guest link. */
export function grantedRole(email: string, emailVerified: boolean): "admin" | "user" {
  return emailVerified && env.ADMIN_EMAILS.includes(email.toLowerCase()) ? "admin" : "user";
}

/** Refuses when the account is the sole owner of an organization others are still in. */
export async function refuseIfSoleOwner(userId: string) {
  const impact = await accountDeletionImpact(userId);
  if (impact.blocking.length > 0) {
    throw authRefusal(
      "SOLE_OWNER_MUST_TRANSFER",
      `Transfer ownership first: ${impact.blocking.map((o) => o.name).join(", ")}`,
    );
  }
  return impact;
}

/**
 * The whole deletion of an account, in one transaction. Every deletion path calls it,
 * including the cleanup's sweep of abandoned guests.
 */
export async function eraseAccount(
  user: { id: string; email: string },
  actor: { id: string } | null,
): Promise<void> {
  await withTransaction(async (tx) => {
    // First, because the lock order takes the admins' accounts before the organizations.
    await refuseLosingLastAdmin(user.id, tx);
    const impact = await refuseIfSoleOwner(user.id);
    await deleteOrganizationsAs(impact.abandoned, actor, { reason: "account_deleted" });
    // Under the locks the count took, so a concurrent count sees them gone.
    await leaveEveryOrganization(user.id);
    await eraseInvitationsTo(user.email);
    // Before the row's delete, which nulls `actor_id`, so the actor's entries can still be found.
    const scrubbed = await scrubAuditPersonalData({ id: user.id, email: user.email }, tx);
    await deleteUserRow(user.id, tx);
    // Enqueued in this transaction, so PostHog's erasure is retried until it succeeds.
    await enqueueAnalyticsErasure(user.id, tx);
    await accountErasedHook.get()(user.id, tx);
    afterCommit(() => {
      if (scrubbed > 0) log.info("audit entries scrubbed", { userId: user.id, entries: scrubbed });
    });
  });
}
