import { and, eq, gt, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../../db/batch";
import { oneOrNull } from "../../../db/returning";
import { invitation } from "../../../db/schema/auth";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  locked,
  scoped,
} from "../../../db/tenant";

// Invitations across organizations: their expiry, their retention and their erasure.

declare module "../../../db/tenant" {
  interface CrossTenantReasons {
    "invitation-expiry": {
      kind: "retention";
      why: "db:cleanup marks pending invitations past their expiry as expired, in every organization: bounded by time, it returns what each organization's audit entry names";
    };
    "invitation-retention": {
      kind: "retention";
      why: "db:cleanup deletes the invitations no longer pending past their retention, in every organization: bounded by time, it returns ids to count";
    };
    "invitation-erasure": {
      kind: "erasure";
      why: "a deleted account's address leaves the invitations of every organization: scoped to one, the address would stay in all the others";
    };
  }
  interface GrantReasons {
    "expired-invitation": "db:cleanup records each invitation it expired in the log of the organization the invitation names";
  }
}

/** Settled invitations past `cutoff`, deleted because each keeps the address it was sent to. */
export function deleteInvitationsSettledBefore(
  cutoff: Date,
  options: BatchOptions = {},
): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteInvitationsSettledBefore",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(invitation)
        .where(
          crossTenant(
            "invitation-retention",
            inArray(
              invitation.id,
              tx
                .select({ id: invitation.id })
                .from(invitation)
                .where(and(ne(invitation.status, "pending"), lt(invitation.expiresAt, cutoff)))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ id: invitation.id }),
  }).then(rowsRead);
}

export async function deleteInvitationsTo(
  email: string,
  tx: Executor = executor(),
): Promise<number> {
  const deleted = await tx
    .delete(invitation)
    .where(
      crossTenant("invitation-erasure", sql`lower(${invitation.email}) = ${email.toLowerCase()}`),
    )
    .returning({ id: invitation.id });
  return deleted.length;
}

/** For an invitation whose email the provider refused, so the address can be invited again at once. */
export async function deleteUnsentInvitation(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .delete(invitation)
    .where(scoped(invitation, grant, eq(invitation.id, id), eq(invitation.status, "pending")));
}

/** What a new invitation to the address replaces. */
export async function pendingInvitationsTo(
  grant: Grant,
  email: string,
  tx: Executor = executor(),
): Promise<string[]> {
  const rows = await tx
    .select({ id: invitation.id })
    .from(invitation)
    .where(
      scoped(
        invitation,
        grant,
        eq(invitation.status, "pending"),
        sql`lower(${invitation.email}) = ${email.toLowerCase()}`,
        gt(invitation.expiresAt, sql`now()`),
      ),
    );
  return rows.map((row) => row.id);
}

/** Restores the invitations Better Auth cancelled before the new one's email was refused. */
export async function restoreReplacedInvitations(
  grant: Grant,
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(invitation)
    .set({ status: "pending" })
    .where(
      scoped(
        invitation,
        grant,
        inArray(invitation.id, [...ids]),
        eq(invitation.status, "canceled"),
      ),
    );
}

export function expireInvitationsTo(
  grant: Grant,
  email: string,
  tx: Executor = executor(),
): Promise<{ id: string; email: string }[]> {
  return tx
    .update(invitation)
    .set({ status: "expired" })
    .where(
      scoped(
        invitation,
        grant,
        eq(invitation.status, "pending"),
        sql`lower(${invitation.email}) = ${email.toLowerCase()}`,
        lte(invitation.expiresAt, sql`now()`),
      ),
    )
    .returning({ id: invitation.id, email: invitation.email });
}

/** Better Auth refuses an expired invitation but still lists it as pending, so this fixes the status. */
export async function expireInvitationBatch(
  now: Date,
  limit: number,
  tx: Executor = executor(),
): Promise<{ id: string; grant: Grant; email: string }[]> {
  const expired = await tx
    .update(invitation)
    .set({ status: "expired" })
    .where(
      crossTenant(
        "invitation-expiry",
        // Rechecked on the update, so a row another run expired meanwhile is not recorded twice.
        eq(invitation.status, "pending"),
        inArray(
          invitation.id,
          locked(
            invitation,
            tx
              .select({ id: invitation.id })
              .from(invitation)
              .where(and(eq(invitation.status, "pending"), lt(invitation.expiresAt, now)))
              .limit(limit),
            { skipLocked: true },
          ),
        ),
      ),
    )
    .returning({
      id: invitation.id,
      organizationId: invitation.organizationId,
      email: invitation.email,
    });
  return expired.map(({ organizationId, ...row }) => ({
    ...row,
    grant: grantAccess(organizationId, "expired-invitation"),
  }));
}

const PENDING_INVITATION = {
  id: invitation.id,
  organizationId: invitation.organizationId,
  email: invitation.email,
  role: invitation.role,
  status: invitation.status,
  expiresAt: invitation.expiresAt,
  createdAt: invitation.createdAt,
  inviterId: invitation.inviterId,
};

/**
 * Past its expiry too, marked by the cleanup or not: a resend is how an invitation that ran out
 * comes back, the members page offering it (14/12/2026). A waiting one comes first.
 */
export function pendingInvitationOf(grant: Grant, email: string, tx: Executor = executor()) {
  return oneOrNull(
    tx
      .select(PENDING_INVITATION)
      .from(invitation)
      .where(
        scoped(
          invitation,
          grant,
          inArray(invitation.status, ["pending", "expired"]),
          sql`lower(${invitation.email}) = ${email.toLowerCase()}`,
        ),
      )
      .orderBy(sql`${invitation.status} = 'pending' desc`)
      .limit(1),
  );
}

export function refreshInvitationRow(
  grant: Grant,
  id: string,
  expiresAt: Date,
  tx: Executor = executor(),
) {
  return oneOrNull(
    tx
      .update(invitation)
      .set({ expiresAt, status: "pending" })
      .where(
        scoped(
          invitation,
          grant,
          eq(invitation.id, id),
          inArray(invitation.status, ["pending", "expired"]),
        ),
      )
      .returning(PENDING_INVITATION),
  );
}
