import type { Access, TargetKind } from "@app/types/modules/access/enums";
import { GUEST_ROLE } from "@app/types/modules/auth/enums";
import { and, countDistinct, eq, inArray, isNull, ne, notExists, or, sql } from "drizzle-orm";
import { latestFirst, oldestFirst } from "../../db/keyset";
import { one, oneOrNull } from "../../db/returning";
import { invitation, member, organization, user } from "../../db/schema/auth";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  liveOrganization,
  locked,
  scoped,
  scopedValues,
  tenantFrom,
  unscoped,
} from "../../db/tenant";
import { shares } from "./schema";

declare module "../../db/tenant" {
  interface TenantLookupReasons {
    "invitation-link": "an invitation's or a share's email link names its invitation by its id, the link's own secret";
  }
  interface GrantReasons {
    "person-share": "the person's own waiting share names the organization it was given in (sharesWaitingFor)";
    "invitation-accepted": "Better Auth accepted an invitation into the organization it names, the member row written (auth/invitation-accepted.ts)";
  }
  interface CrossTenantReasons {
    "person-shares": {
      kind: "membership";
      why: "a person's own shares, and the invitations and shares waiting for their own verified address, read for where they land and for their onboarding";
    };
  }
}

/** The shares naming a target for one person: the project's, and the board's when the target is one. */
export async function accessesOf(
  grant: Grant,
  userId: string,
  projectId: string,
  boardId: string | null,
  tx: Executor = executor(),
): Promise<Access[]> {
  const rows = await tx
    .select({ access: shares.access })
    .from(shares)
    .innerJoin(member, eq(member.id, shares.memberId))
    .where(
      scoped(
        shares,
        grant,
        eq(member.userId, userId),
        eq(shares.projectId, projectId),
        boardId === null
          ? isNull(shares.boardId)
          : or(isNull(shares.boardId), eq(shares.boardId, boardId)),
      ),
    );
  return rows.map((row) => row.access);
}

/** A person's shares on many projects at once, the project's own and its boards' (`projectAccessesOf`). */
export async function sharesOfPersonIn(
  grant: Grant,
  userId: string,
  projectIds: readonly string[],
  tx: Executor = executor(),
): Promise<{ projectId: string; boardId: string | null; access: Access }[]> {
  if (projectIds.length === 0) return [];
  return tx
    .select({ projectId: shares.projectId, boardId: shares.boardId, access: shares.access })
    .from(shares)
    .innerJoin(member, eq(member.id, shares.memberId))
    .where(scoped(shares, grant, eq(member.userId, userId), inArray(shares.projectId, projectIds)));
}

/** Each of these members' role, on a row for each share they hold on these projects or on their boards. */
export async function membersOn(
  grant: Grant,
  memberIds: readonly string[],
  projectIds: readonly string[],
  tx: Executor = executor(),
): Promise<{ memberId: string; role: string; projectId: string | null; boardId: string | null }[]> {
  if (memberIds.length === 0) return [];
  return tx
    .select({
      memberId: member.id,
      role: member.role,
      projectId: shares.projectId,
      boardId: shares.boardId,
    })
    .from(member)
    .leftJoin(
      shares,
      and(
        eq(shares.organizationId, member.organizationId),
        eq(shares.memberId, member.id),
        inArray(shares.projectId, [...projectIds]),
      ),
    )
    .where(
      unscoped(
        member,
        eq(member.organizationId, grant.organizationId),
        inArray(member.id, [...memberIds]),
      ),
    );
}

/** The guests a project or a board of it is shared with, each share's board `null` for the project's. */
export async function guestSharesOn(
  grant: Grant,
  projectId: string,
  tx: Executor = executor(),
): Promise<{ memberId: string; boardId: string | null }[]> {
  const rows = await tx
    .select({ memberId: shares.memberId, boardId: shares.boardId })
    .from(shares)
    .innerJoin(member, eq(member.id, shares.memberId))
    .where(scoped(shares, grant, eq(shares.projectId, projectId), eq(member.role, GUEST_ROLE)));
  return rows.flatMap((row) =>
    row.memberId ? [{ memberId: row.memberId, boardId: row.boardId }] : [],
  );
}

/** The guests each project, or a board of it, is shared with, counted once a project. */
export async function guestsOn(
  grant: Grant,
  projectIds: readonly string[],
  tx: Executor = executor(),
): Promise<Map<string, number>> {
  if (projectIds.length === 0) return new Map();
  const rows = await tx
    .select({ projectId: shares.projectId, count: countDistinct(shares.memberId) })
    .from(shares)
    .innerJoin(member, eq(member.id, shares.memberId))
    .where(
      scoped(shares, grant, inArray(shares.projectId, projectIds), eq(member.role, GUEST_ROLE)),
    )
    .groupBy(shares.projectId);
  return new Map(rows.map((row) => [row.projectId, row.count]));
}

/**
 * Deletes every share on a project, or on a board, as its purge does; then the memberships of the
 * guests it took shares from and left with none (decision 0027). Run with the archives' entry locked: it locks no row of
 * its own, which the lock order would refuse after the entry.
 */
export async function deleteSharesOn(
  grant: Grant,
  target: { kind: TargetKind; id: string },
  tx: Executor,
): Promise<void> {
  const taken = await tx
    .delete(shares)
    .where(
      scoped(
        shares,
        grant,
        target.kind === "project" ? eq(shares.projectId, target.id) : eq(shares.boardId, target.id),
      ),
    )
    .returning({ memberId: shares.memberId });
  // Only the guests it took shares from: a guest whose acceptance is handing their shares over is
  // never swept. Open race: a share given to one of these guests on another target while the purge
  // runs is not seen by `notExists`, and goes with the membership (its key cascades). Closing it
  // takes the memberships' locks before the entry's, a change of the lock order to design first.
  const held = taken.flatMap((row) => (row.memberId ? [row.memberId] : []));
  if (held.length === 0) return;
  await tx.delete(member).where(
    unscoped(
      member,
      eq(member.organizationId, grant.organizationId),
      eq(member.role, GUEST_ROLE),
      inArray(member.id, held),
      notExists(
        tx
          .select({ id: shares.id })
          .from(shares)
          .where(scoped(shares, grant, eq(shares.memberId, member.id))),
      ),
    ),
  );
}

const SHARE_COLUMNS = {
  id: shares.id,
  projectId: shares.projectId,
  boardId: shares.boardId,
  memberId: shares.memberId,
  pendingEmail: shares.pendingEmail,
  access: shares.access,
  revision: shares.revision,
  createdAt: shares.createdAt,
  personName: user.name,
  personEmail: user.email,
  personUserId: user.id,
};

export type ShareRow = {
  id: string;
  projectId: string;
  boardId: string | null;
  memberId: string | null;
  pendingEmail: string | null;
  access: Access;
  revision: number;
  createdAt: Date;
  personName: string | null;
  personEmail: string | null;
  personUserId: string | null;
};

/** Who holds a share on exactly this target, oldest first. */
export async function sharesOfTarget(
  grant: Grant,
  kind: TargetKind,
  id: string,
  tx: Executor = executor(),
): Promise<ShareRow[]> {
  return tx
    .select(SHARE_COLUMNS)
    .from(shares)
    .leftJoin(member, eq(member.id, shares.memberId))
    .leftJoin(user, eq(user.id, member.userId))
    .where(
      scoped(
        shares,
        grant,
        kind === "project"
          ? and(eq(shares.projectId, id), isNull(shares.boardId))
          : eq(shares.boardId, id),
      ),
    )
    .orderBy(...oldestFirst(shares.createdAt, shares.id));
}

export async function findShare(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<ShareRow | null> {
  return oneOrNull(
    tx
      .select(SHARE_COLUMNS)
      .from(shares)
      .leftJoin(member, eq(member.id, shares.memberId))
      .leftJoin(user, eq(user.id, member.userId))
      .where(scoped(shares, grant, eq(shares.id, id)))
      .limit(1),
  );
}

export async function lockShare(grant: Grant, id: string, tx: Executor = executor()) {
  return oneOrNull(
    locked(
      shares,
      tx
        .select({ id: shares.id, revision: shares.revision, pendingEmail: shares.pendingEmail })
        .from(shares)
        .where(scoped(shares, grant, eq(shares.id, id)))
        .limit(1),
    ),
  );
}

/** A membership of the organization, locked before any share it holds (`share` locks after `member`). */
export async function lockMembership(grant: Grant, memberId: string, tx: Executor) {
  return oneOrNull(
    locked(
      member,
      tx
        .select({ id: member.id, role: member.role })
        .from(member)
        .where(
          unscoped(
            member,
            eq(member.id, memberId),
            eq(member.organizationId, grant.organizationId),
          ),
        )
        .limit(1),
    ),
  );
}

/** AUTH-09: the address a pending invitation was mailed to, found by the link's id alone. */
/**
 * An invitation to `email` that ran out, named by its link: its organization's name and when it
 * lapsed, marked by the cleanup or not yet (14/12/2026).
 */
export function lapsedInvitationOf(id: string, email: string, tx: Executor = executor()) {
  return oneOrNull(
    tx
      .select({ organizationName: organization.name, expiresAt: invitation.expiresAt })
      .from(invitation)
      .innerJoin(organization, eq(organization.id, invitation.organizationId))
      .where(
        and(
          tenantFrom(
            "invitation-link",
            invitation,
            eq(invitation.id, id),
            sql`lower(${invitation.email}) = ${email.toLowerCase()}`,
            or(
              eq(invitation.status, "expired"),
              and(eq(invitation.status, "pending"), sql`${invitation.expiresAt} <= now()`),
            ),
          ),
          isNull(organization.deletedAt),
        ),
      )
      .limit(1),
  );
}

export async function invitationAddress(id: string, tx: Executor = executor()) {
  const row = await oneOrNull(
    tx
      .select({ email: invitation.email })
      .from(invitation)
      .where(
        tenantFrom(
          "invitation-link",
          invitation,
          eq(invitation.id, id),
          eq(invitation.status, "pending"),
          sql`${invitation.expiresAt} > now()`,
        ),
      )
      .limit(1),
  );
  return row?.email ?? null;
}

/** The members of the organization, never a guest among them (decision 0027). */
export async function countedMembers(grant: Grant, tx: Executor = executor()): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(member)
    .where(
      unscoped(
        member,
        eq(member.organizationId, grant.organizationId),
        ne(member.role, GUEST_ROLE),
      ),
    );
  return row?.count ?? 0;
}

/** The membership an address holds in the organization, a guest's included. */
export async function membershipByEmail(grant: Grant, email: string, tx: Executor = executor()) {
  return oneOrNull(
    tx
      .select({ memberId: member.id, userId: user.id, role: member.role })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(
        unscoped(
          member,
          eq(member.organizationId, grant.organizationId),
          eq(sql`lower(${user.email})`, email),
        ),
      )
      .limit(1),
  );
}

export async function pendingInvitationTo(grant: Grant, email: string, tx: Executor = executor()) {
  return oneOrNull(
    tx
      .select({ id: invitation.id, role: invitation.role })
      .from(invitation)
      .where(
        scoped(
          invitation,
          grant,
          eq(sql`lower(${invitation.email})`, email),
          eq(invitation.status, "pending"),
          sql`${invitation.expiresAt} > now()`,
        ),
      )
      .limit(1),
  );
}

/**
 * A share's invitation, written here rather than by Better Auth, whose inviting is the members page's act.
 * Two shares to one new address at once: the second waits on the first's pending row (the one pending
 * invitation an address may have, `invitation_pending_email_idx`), inserts nothing, and follows it.
 */
export async function insertGuestInvitation(
  grant: Grant,
  values: { email: string; inviterId: string; expiresAt: Date },
  tx: Executor = executor(),
): Promise<string> {
  const [row] = await tx
    .insert(invitation)
    .values(scopedValues(grant, { ...values, role: GUEST_ROLE, status: "pending" }))
    .onConflictDoNothing()
    .returning({ id: invitation.id });
  if (row) return row.id;
  const waiting = await pendingInvitationTo(grant, values.email, tx);
  if (!waiting) throw new Error("an invitation conflicted with none pending to its address");
  return waiting.id;
}

type Holder = { memberId: string } | { pendingEmail: string };

/**
 * One share per holder and target: a second one to the same changes its access. One statement, so two
 * at once never both insert: the second updates what the first wrote (each unique index names its case).
 */
export async function upsertShare(
  grant: Grant,
  values: {
    projectId: string;
    boardId: string | null;
    access: Access;
    sharedByUserId: string;
  } & Holder,
  tx: Executor = executor(),
): Promise<{ id: string; created: boolean }> {
  const byMember = "memberId" in values;
  const onBoard = values.boardId !== null;
  const target = byMember
    ? [shares.memberId, onBoard ? shares.boardId : shares.projectId]
    : [shares.organizationId, shares.pendingEmail, onBoard ? shares.boardId : shares.projectId];
  const row = await one(
    tx
      .insert(shares)
      .values(
        scopedValues(grant, {
          projectId: values.projectId,
          boardId: values.boardId,
          access: values.access,
          sharedByUserId: values.sharedByUserId,
          memberId: byMember ? values.memberId : null,
          pendingEmail: byMember ? null : values.pendingEmail,
        }),
      )
      .onConflictDoUpdate({
        target,
        targetWhere: onBoard ? sql`${shares.boardId} is not null` : sql`${shares.boardId} is null`,
        set: { access: values.access, revision: sql`${shares.revision} + 1` },
      })
      .returning({ id: shares.id, created: sql<boolean>`xmax = 0` }),
    "an upsert answers its row",
  );
  return row;
}

export async function setShareAccess(
  grant: Grant,
  id: string,
  access: Access,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(shares)
    .set({ access, revision: sql`${shares.revision} + 1` })
    .where(scoped(shares, grant, eq(shares.id, id)));
}

export async function deleteShareRow(grant: Grant, id: string, tx: Executor = executor()) {
  await tx.delete(shares).where(scoped(shares, grant, eq(shares.id, id)));
}

export async function sharesHeldBy(grant: Grant, memberId: string, tx: Executor = executor()) {
  const [row] = await tx
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(shares)
    .where(scoped(shares, grant, eq(shares.memberId, memberId)));
  return row?.count ?? 0;
}

/**
 * A guest's invitation, withdrawn with the last share that waited on their address: accepted, it
 * would make a member of someone nothing is shared with. One to a member's place stands.
 */
export async function withdrawGuestInvitation(
  grant: Grant,
  email: string,
  tx: Executor,
): Promise<void> {
  const waiting = tx
    .select({ id: shares.id })
    .from(shares)
    .where(scoped(shares, grant, eq(shares.pendingEmail, email)));
  await tx
    .update(invitation)
    .set({ status: "canceled" })
    .where(
      scoped(
        invitation,
        grant,
        eq(sql`lower(${invitation.email})`, email),
        eq(invitation.status, "pending"),
        eq(invitation.role, GUEST_ROLE),
        notExists(waiting),
      ),
    );
}

/** A guest's membership, ended with their last share there (decision 0027). */
export async function deleteGuestMembership(
  grant: Grant,
  memberId: string,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .delete(member)
    .where(
      unscoped(
        member,
        eq(member.id, memberId),
        eq(member.organizationId, grant.organizationId),
        eq(member.role, GUEST_ROLE),
      ),
    );
}

/** The share a person was given last, in a live organization: where a guest lands (AUTH-10). */
export async function lastShareOf(userId: string, tx: Executor = executor()) {
  return oneOrNull(
    tx
      .select({
        organizationId: shares.organizationId,
        projectId: shares.projectId,
        boardId: shares.boardId,
      })
      .from(shares)
      .innerJoin(member, eq(member.id, shares.memberId))
      .where(
        crossTenant(
          "person-shares",
          eq(member.userId, userId),
          liveOrganization(shares.organizationId),
        ),
      )
      .orderBy(...latestFirst(shares.createdAt, shares.id))
      .limit(1),
  );
}

/** The shares waiting for an address, newest first, with who gave each and their organization's grant (ONB-03). */
export async function sharesWaitingFor(email: string, tx: Executor = executor()) {
  const rows = await tx
    .select({
      organizationId: shares.organizationId,
      projectId: shares.projectId,
      boardId: shares.boardId,
      access: shares.access,
      by: user.name,
    })
    .from(shares)
    .leftJoin(user, eq(user.id, shares.sharedByUserId))
    .where(
      crossTenant(
        "person-shares",
        eq(shares.pendingEmail, email),
        liveOrganization(shares.organizationId),
      ),
    )
    .orderBy(...latestFirst(shares.createdAt, shares.id));
  return rows.map((row) => ({ ...row, grant: grantAccess(row.organizationId, "person-share") }));
}

/** The invitations waiting for an address, with whose and into which organization (ONB-06). */
export async function invitationsWaitingFor(email: string, tx: Executor = executor()) {
  return tx
    .select({
      id: invitation.id,
      organizationId: invitation.organizationId,
      role: invitation.role,
      organization: organization.name,
      by: user.name,
    })
    .from(invitation)
    .innerJoin(organization, eq(organization.id, invitation.organizationId))
    .innerJoin(user, eq(user.id, invitation.inviterId))
    .where(
      crossTenant(
        "person-shares",
        eq(sql`lower(${invitation.email})`, email),
        eq(invitation.status, "pending"),
        sql`${invitation.expiresAt} > now()`,
        liveOrganization(invitation.organizationId),
      ),
    )
    .orderBy(...latestFirst(invitation.createdAt, invitation.id));
}

/**
 * Joins as a guest every organization whose share invitation waits for the address, and hands
 * each share waiting there to the membership (ONB-03). Answers each, `made` when it is new.
 */
export async function acceptGuestInvitations(
  userId: string,
  email: string,
  tx: Executor,
): Promise<{ organizationId: string; memberId: string; made: boolean; grant: Grant }[]> {
  const waiting = await tx
    .select({ id: invitation.id, organizationId: invitation.organizationId })
    .from(invitation)
    .where(
      crossTenant(
        "person-shares",
        eq(sql`lower(${invitation.email})`, email),
        eq(invitation.role, GUEST_ROLE),
        eq(invitation.status, "pending"),
        sql`${invitation.expiresAt} > now()`,
        liveOrganization(invitation.organizationId),
      ),
    );
  const joined: { organizationId: string; memberId: string; made: boolean; grant: Grant }[] = [];
  for (const { id, organizationId } of waiting) {
    const held = await oneOrNull(
      tx
        .select({ id: member.id })
        .from(member)
        .where(
          unscoped(member, eq(member.userId, userId), eq(member.organizationId, organizationId)),
        )
        .limit(1),
    );
    const memberId =
      held?.id ??
      (
        await one(
          tx
            .insert(member)
            .values({ organizationId, userId, role: GUEST_ROLE })
            .returning({ id: member.id }),
          "an insert answers its row",
        )
      ).id;
    await tx
      .update(invitation)
      .set({ status: "accepted" })
      .where(crossTenant("person-shares", eq(invitation.id, id)));
    await tx
      .update(shares)
      .set({ memberId, pendingEmail: null })
      .where(
        crossTenant(
          "person-shares",
          eq(shares.organizationId, organizationId),
          eq(shares.pendingEmail, email),
        ),
      );
    joined.push({
      organizationId,
      memberId,
      made: !held,
      grant: grantAccess(organizationId, "person-share"),
    });
  }
  return joined;
}

/** The shares waiting on an address in one organization, handed to the membership just made. */
export async function handOverShares(
  organizationId: string,
  memberId: string,
  email: string,
  tx: Executor = executor(),
): Promise<void> {
  const grant = grantAccess(organizationId, "invitation-accepted");
  await tx
    .update(shares)
    .set({ memberId, pendingEmail: null })
    .where(scoped(shares, grant, eq(shares.pendingEmail, email.toLowerCase())));
}

/** Whether a person belongs to an organization with a role other than `guest`. */
export async function heldNonGuestOrganization(
  userId: string,
  preferred: string | null,
  tx: Executor = executor(),
): Promise<string | null> {
  const row = await oneOrNull(
    tx
      .select({ organizationId: member.organizationId })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(
        unscoped(
          member,
          eq(member.userId, userId),
          ne(member.role, GUEST_ROLE),
          liveOrganization(member.organizationId),
        ),
      )
      .orderBy(
        preferred ? sql`${member.organizationId} = ${preferred} desc` : member.organizationId,
        organization.name,
      )
      .limit(1),
  );
  return row?.organizationId ?? null;
}

/**
 * SHR-13: who may share a board of the organization, by their role there: its owners, admins and
 * editors, `limit` at most.
 */
export async function sharersOf(grant: Grant, limit: number, tx: Executor = executor()) {
  const rows = await tx
    .select({ userId: member.userId })
    .from(member)
    .where(
      unscoped(
        member,
        eq(member.organizationId, grant.organizationId),
        inArray(member.role, ["owner", "admin", "editor"]),
      ),
    )
    .limit(limit);
  return rows.map((row) => row.userId);
}
