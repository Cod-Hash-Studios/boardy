import { GUEST_ROLE, OWNER_ROLE } from "@app/types/modules/auth/enums";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { oneOrNull } from "../../../db/returning";
import { invitation, member, organization, user } from "../../../db/schema/auth";
import {
  crossTenant,
  type Executor,
  executor,
  liveOrganization,
  locked,
  unscoped,
} from "../../../db/tenant";

// Memberships and roles: who belongs to which organization.

declare module "../../../db/tenant" {
  interface CrossTenantReasons {
    "invitation-of-member": {
      kind: "membership";
      why: "an invitation a person may act on is one of any organization they are a member of, whichever is active: the join on member is the scope";
    };
  }
}

export async function isMemberOfNamed(
  userId: string,
  named: { id: string } | { slug: string },
  tx: Executor = executor(),
): Promise<boolean> {
  const row = await oneOrNull(
    tx
      .select({ id: member.id })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(
        unscoped(
          member,
          eq(member.userId, userId),
          liveOrganization(member.organizationId),
          "id" in named ? eq(organization.id, named.id) : eq(organization.slug, named.slug),
        ),
      )
      .limit(1),
  );
  return row !== null;
}

/** The role held in an organization named by its id or its slug, as Better Auth's endpoints take either. */
export async function roleInNamed(
  userId: string,
  named: { id: string } | { slug: string },
  tx: Executor = executor(),
): Promise<string | null> {
  const row = await oneOrNull(
    tx
      .select({ role: member.role })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(
        unscoped(
          member,
          eq(member.userId, userId),
          liveOrganization(member.organizationId),
          "id" in named ? eq(organization.id, named.id) : eq(organization.slug, named.slug),
        ),
      )
      .limit(1),
  );
  return row?.role ?? null;
}

export async function isOrganizationMember(
  userId: string,
  organizationId: string,
  tx: Executor = executor(),
): Promise<boolean> {
  const row = await oneOrNull(
    tx
      .select({ id: member.id })
      .from(member)
      .where(
        unscoped(
          member,
          eq(member.organizationId, organizationId),
          eq(member.userId, userId),
          liveOrganization(member.organizationId),
        ),
      )
      .limit(1),
  );
  return row !== null;
}

/** May hold several comma-separated roles, as Better Auth writes them. Read it with `@app/utils/roles`. */
export async function memberRole(
  userId: string,
  organizationId: string,
  tx: Executor = executor(),
): Promise<string | null> {
  const row = await oneOrNull(
    tx
      .select({ role: member.role })
      .from(member)
      .where(
        unscoped(
          member,
          eq(member.organizationId, organizationId),
          eq(member.userId, userId),
          liveOrganization(member.organizationId),
        ),
      )
      .limit(1),
  );
  return row?.role ?? null;
}

/**
 * Locks the membership to the end of the transaction, so a role change waits.
 * Call it after `lockOrganizationRows`, as the lock order requires.
 */
export async function lockedMemberRole(
  userId: string,
  organizationId: string,
  tx: Executor = executor(),
): Promise<string | null> {
  const row = await oneOrNull(
    locked(
      member,
      tx
        .select({ role: member.role })
        .from(member)
        .where(
          unscoped(
            member,
            and(eq(member.organizationId, organizationId), eq(member.userId, userId)),
          ),
        )
        .limit(1),
    ),
  );
  return row?.role ?? null;
}

export async function isMembershipOf(
  memberId: string,
  organizationId: string,
  tx: Executor = executor(),
): Promise<boolean> {
  const row = await oneOrNull(
    tx
      .select({ id: member.id })
      .from(member)
      .where(unscoped(member, eq(member.organizationId, organizationId), eq(member.id, memberId)))
      .limit(1),
  );
  return row !== null;
}

/** Whichever organization is active. */
export async function isInvitationOfMember(
  invitationId: string,
  userId: string,
  tx: Executor = executor(),
): Promise<boolean> {
  const row = await oneOrNull(
    tx
      .select({ id: invitation.id })
      .from(invitation)
      .innerJoin(member, eq(member.organizationId, invitation.organizationId))
      .where(
        crossTenant(
          "invitation-of-member",
          eq(invitation.id, invitationId),
          eq(member.userId, userId),
          liveOrganization(member.organizationId),
        ),
      )
      .limit(1),
  );
  return row !== null;
}

/** The oldest membership, for a fresh session. */
/**
 * The organization used last while still held (AUTH-11), else the first held by name, one where the person
 * is more than a guest before any; none for a person who holds none.
 */
export async function initialOrganizationId(
  userId: string,
  tx: Executor = executor(),
): Promise<string | null> {
  const row = await oneOrNull(
    tx
      .select({ organizationId: member.organizationId })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(unscoped(member, eq(member.userId, userId), liveOrganization(member.organizationId)))
      .orderBy(
        // One where the person is more than a guest first, so the landing and the session agree.
        sql`${member.role} = ${GUEST_ROLE}`,
        sql`${member.organizationId} = (select ${user.lastOrganizationId} from ${user} where ${user.id} = ${userId}) desc nulls last`,
        asc(organization.name),
        asc(organization.id),
      )
      .limit(1),
  );
  return row?.organizationId ?? null;
}

/** Ten held at most, a guest's memberships uncounted (decision 0027). */
export async function heldMembershipCount(
  userId: string,
  tx: Executor = executor(),
): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(member)
    .where(
      unscoped(
        member,
        eq(member.userId, userId),
        ne(member.role, GUEST_ROLE),
        liveOrganization(member.organizationId),
      ),
    );
  return row?.count ?? 0;
}

/** The live organizations a person belongs to, a guest's included, by name: where a copy may go. */
export async function organizationsOfPerson(
  userId: string,
  tx: Executor = executor(),
): Promise<{ id: string; name: string }[]> {
  return (
    tx
      .select({ id: organization.id, name: organization.name })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      // `unscoped`: a person's organizations is a cross-organization question.
      .where(unscoped(member, eq(member.userId, userId), liveOrganization(member.organizationId)))
      .orderBy(organization.name, organization.id)
  );
}

export async function membershipsWithCounts(userId: string, tx: Executor = executor()) {
  return (
    tx
      .select({
        id: organization.id,
        name: organization.name,
        role: member.role,
        // A guest is never counted among the members (decision 0027).
        members: sql<number>`(select count(*)::int from ${member} m where m.organization_id = ${organization.id} and m.role <> ${GUEST_ROLE})`,
        // Not `role = OWNER_ROLE`: Better Auth stores roles comma-joined, so `"owner,admin"` is an owner too.
        owners: sql<number>`(select count(*)::int from ${member} m where m.organization_id = ${organization.id} and ${OWNER_ROLE} = any(select btrim(r) from unnest(string_to_array(m.role, ',')) r))`,
      })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      // `unscoped`: a person's organizations is a cross-organization question.
      .where(unscoped(member, eq(member.userId, userId), liveOrganization(member.organizationId)))
  );
}

/**
 * Locks in id order, so two transactions with overlapping sets wait rather than deadlock.
 * Returns only the live ones.
 */
export async function lockOrganizationRows(
  ids: string[],
  tx: Executor = executor(),
): Promise<{ id: string; name: string }[]> {
  if (ids.length === 0) return [];
  const rows = await locked(
    organization,
    tx
      .select({ id: organization.id, name: organization.name, deletedAt: organization.deletedAt })
      .from(organization)
      .where(unscoped(organization, inArray(organization.id, ids)))
      .orderBy(asc(organization.id)),
  );
  return rows.filter((row) => row.deletedAt === null).map(({ id, name }) => ({ id, name }));
}

export async function organizationIdsOf(
  userId: string,
  tx: Executor = executor(),
): Promise<string[]> {
  const rows = await tx
    .select({ id: member.organizationId })
    .from(member)
    .where(unscoped(member, eq(member.userId, userId)));
  return rows.map((row) => row.id);
}

export async function deleteMembershipsOf(
  userId: string,
  tx: Executor = executor(),
): Promise<void> {
  await tx.delete(member).where(unscoped(member, eq(member.userId, userId)));
}

/** `alone`: the only member in every organization they belong to. */
export async function membershipsOf(
  userId: string,
  tx: Executor = executor(),
): Promise<{ any: boolean; alone: boolean }> {
  const others = alias(member, "other_member");
  const [row] = await tx
    .select({
      mine: sql<number>`count(distinct ${member.organizationId})`.mapWith(Number),
      shared: sql<number>`count(${others.id})`.mapWith(Number),
    })
    .from(member)
    .leftJoin(
      others,
      and(eq(others.organizationId, member.organizationId), ne(others.userId, userId)),
    )
    .where(unscoped(member, eq(member.userId, userId)));
  return { any: (row?.mine ?? 0) > 0, alone: (row?.shared ?? 0) === 0 };
}

/**
 * The user roles of the organization's owners: an owner who is a platform admin frees it of the
 * beta's bounds. Roles hold several, so filtered in code.
 */
export async function ownerUserRoles(
  organizationId: string,
  tx: Executor = executor(),
): Promise<(string | null)[]> {
  const rows = await tx
    .select({ memberRole: member.role, userRole: user.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(unscoped(member, eq(member.organizationId, organizationId)));
  return rows
    .filter((row) => row.memberRole.split(",").some((role) => role.trim() === OWNER_ROLE))
    .map((row) => row.userRole);
}
