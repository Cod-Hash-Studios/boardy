import { OWNER_ROLE } from "@app/types/modules/auth/enums";
import { and, eq } from "drizzle-orm";
import { one, oneOrNull } from "../../../db/returning";
import { member, organization, user } from "../../../db/schema/auth";
import {
  type Executor,
  executor,
  type Grant,
  grantAccess,
  locked,
  unscoped,
} from "../../../db/tenant";

// A person's own organization, made by the onboarding (ONB-01).

declare module "../../../db/tenant" {
  interface GrantReasons {
    "personal-organization": "the organization was inserted in this transaction with the person as its one owner";
  }
}

/**
 * Locked so two onboardings of one person run one after the other.
 * The account comes first in the lock order.
 */
export function lockPersonRow(userId: string, tx: Executor = executor()) {
  return oneOrNull(
    locked(
      user,
      tx
        .select({
          id: user.id,
          name: user.name,
          email: user.email,
          locale: user.locale,
          isAnonymous: user.isAnonymous,
        })
        .from(user)
        .where(unscoped(user, eq(user.id, userId)))
        .limit(1),
    ),
  );
}

export async function memberIdsOf(
  organizationId: string,
  tx: Executor = executor(),
): Promise<string[]> {
  const rows = await tx
    .select({ userId: member.userId })
    .from(member)
    .where(unscoped(member, and(eq(member.organizationId, organizationId))));
  return rows.map((row) => row.userId);
}

/** The caller holds the person's row locked (`lockPersonRow`). */
export async function insertOwnedOrganization(
  userId: string,
  values: { name: string; slug: string },
  tx: Executor = executor(),
): Promise<{ grant: Grant; id: string; name: string }> {
  const created = await one(
    tx
      .insert(organization)
      .values(values)
      .returning({ id: organization.id, name: organization.name }),
    "an inserted organization returns its row",
  );
  await tx.insert(member).values({ organizationId: created.id, userId, role: OWNER_ROLE });
  return { ...created, grant: grantAccess(created.id, "personal-organization") };
}
