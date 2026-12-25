import { LIMITS } from "@app/types";
import type { OrganizationDTO } from "@app/types/modules/organizations/dto";
import type { ORGANIZATION_FIELDS } from "@app/types/modules/organizations/enums";
import type { OrganizationLogoInput } from "@app/types/modules/organizations/inputs";
import { isOwner } from "@app/utils/roles";
import { organizationSlug } from "@app/utils/slug";
import { HOUR } from "@app/utils/time";
import { AppError, notFound } from "../../common/errors";
import { reportError } from "../../common/observability";
import { checkRevision, type IfMatch } from "../../common/revision";
import { BATCH_SIZE } from "../../db/batch";
import { type Grant, type Tx, withTransaction } from "../../db/tenant";
import { type AuditEntry, personActor, recordAudit, recordAudits } from "../audit";
import { readImage } from "../storage";
import {
  deleteDeletedOrganization,
  deletedOrganizationIds,
  deleteInvitationsTo,
  deleteMembershipsOf,
  expireInvitationsTo,
  findOrganizationSettings,
  insertOwnedOrganization,
  lockedMemberRole,
  lockOrganizationRows,
  lockOrganizationSettings,
  lockPersonRow,
  markOrganizationsDeleted,
  markPurgeFailed,
  memberIdsOf,
  membershipsWithCounts,
  organizationIdsOf,
  purgeOrganizationRows,
  refreshInvitationRow,
  renameOrganizationRow,
  setOrganizationLogoRow,
  tablesOwnedByOrganizations,
} from "./queries";

/** Not found once its deletion was asked for. */
export async function organizationSettings(grant: Grant): Promise<OrganizationDTO> {
  const row = await findOrganizationSettings(grant);
  if (!row) throw notFound("Organization not found");
  return row;
}

/**
 * The name's only writer. Better Auth's `/organization/update` is closed,
 * since its write and a hook's check would be two statements with no lock between them.
 */
export async function renameOrganization(
  grant: Grant,
  actor: AuditEntry["actor"],
  ifMatch: IfMatch,
  name: string,
): Promise<OrganizationDTO> {
  return withTransaction(async (tx) => {
    const current = await lockOrganizationSettings(grant, tx);
    if (!current) throw notFound("Organization not found");
    checkRevision(ifMatch, current.revision);
    const renamed = await renameOrganizationRow(grant, name, tx);
    await recordAudit(
      {
        grant,
        action: "organization.updated",
        actor,
        targetType: "organization",
        targetId: renamed.id,
        metadata: { fields: ["name"] satisfies (typeof ORGANIZATION_FIELDS)[number][] },
      },
      tx,
    );
    return renamed;
  });
}

/**
 * The logo as its row keeps it: a `data:` address of the bytes sent, their metadata stripped. Read
 * from its bytes, never believed: a PNG, a JPEG or a WebP the declared type agrees with, within the
 * row's bounds.
 */
function logoOf(input: OrganizationLogoInput): string {
  const bound = LIMITS.organizationLogoBytes;
  const tooLarge = () =>
    new AppError(`The logo is larger than ${Math.round(bound / 1000)} KB`, "FILE_TOO_LARGE");
  // Base64 is a third larger than its bytes: refused before decoding a body past the bound.
  if (input.data.length > Math.ceil((bound * 4) / 3) + 4) throw tooLarge();
  const bytes = new Uint8Array(Buffer.from(input.data, "base64"));
  if (bytes.byteLength > bound) throw tooLarge();
  const image = readImage(bytes);
  const declared = input.mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  const agrees =
    image &&
    (declared === image.mediaType ||
      (declared === "image/jpg" && image.mediaType === "image/jpeg"));
  if (!image || !agrees)
    throw new AppError("The logo is no PNG, JPEG or WebP", "FILE_TYPE_REFUSED");
  if (Math.max(image.width, image.height) > LIMITS.organizationLogoSide)
    throw new AppError(
      `The logo is wider or taller than ${LIMITS.organizationLogoSide} pixels`,
      "FILE_TOO_LARGE",
    );
  return `data:${image.mediaType};base64,${Buffer.from(image.bytes).toString("base64")}`;
}

/**
 * The logo's only writer, `null` taking it away: kept with the organization's row, so every read of
 * the organization holds it and nothing else is stored, signed or purged for it.
 */
export async function setOrganizationLogo(
  grant: Grant,
  actor: AuditEntry["actor"],
  ifMatch: IfMatch,
  input: OrganizationLogoInput | null,
): Promise<OrganizationDTO> {
  const logo = input ? logoOf(input) : null;
  return withTransaction(async (tx) => {
    const current = await lockOrganizationSettings(grant, tx);
    if (!current) throw notFound("Organization not found");
    checkRevision(ifMatch, current.revision);
    if (current.logo === logo) return current;
    const written = await setOrganizationLogoRow(grant, logo, tx);
    await recordAudit(
      {
        grant,
        action: "organization.updated",
        actor,
        targetType: "organization",
        targetId: written.id,
        metadata: { fields: ["logo"] satisfies (typeof ORGANIZATION_FIELDS)[number][] },
      },
      tx,
    );
    return written;
  });
}

/**
 * Without this, a deleted account would leave organizations with no member, which no one could delete.
 * A sole owner with other members must transfer ownership first: promoting someone would decide for them.
 */
export interface DeletionImpact {
  blocking: { id: string; name: string }[];
  /** Where they are the last member: deleted with the account. */
  abandoned: string[];
}

/**
 * Locks the person's organizations until the caller's transaction ends, so two owners deleting
 * their accounts at once count one after the other.
 */
export async function accountDeletionImpact(userId: string): Promise<DeletionImpact> {
  return withTransaction(async (tx) => {
    await lockOrganizationRows(await organizationIdsOf(userId, tx), tx);
    const rows = await membershipsWithCounts(userId, tx);
    return {
      blocking: rows
        .filter((row) => isOwner(row.role) && row.owners === 1 && row.members > 1)
        .map((row) => ({ id: row.id, name: row.name })),
      abandoned: rows.filter((row) => row.members === 1).map((row) => row.id),
    };
  });
}

/** Must run in the transaction that counted (`accountDeletionImpact`), so the next count sees them gone. */
export async function leaveEveryOrganization(userId: string): Promise<void> {
  await deleteMembershipsOf(userId);
}

/**
 * Runs before a new invitation to the address. Better Auth treats an expired one as none and inserts another,
 * which `invitation_pending_email_idx` would refuse while the old one still says pending.
 */
export async function expireStaleInvitations(grant: Grant, email: string): Promise<void> {
  await withTransaction(async (tx) => {
    const expired = await expireInvitationsTo(grant, email, tx);
    await recordAudits(
      expired.map((row) => ({
        grant,
        action: "member.invitation_expired" as const,
        actor: null,
        targetType: "invitation" as const,
        targetId: row.id,
        metadata: { email: row.email },
      })),
      tx,
    );
  });
}

/** Every invitation to a deleted account's address, in every organization and status. */
export async function eraseInvitationsTo(email: string): Promise<number> {
  return deleteInvitationsTo(email);
}

/** The shape Better Auth's `/organization/delete` answers. */
export type DeletedOrganization = Awaited<ReturnType<typeof markOrganizationsDeleted>>[number];

/**
 * The one writer of every organization deletion. From the commit no one is a member and no read finds them.
 * The worker then purges what remains, found by the tombstone, so the mark commits or rolls back with the caller.
 */
export async function markDeleted(
  ids: string[],
  tx: Tx,
  keep: (live: string[]) => Promise<string[]> = async (live) => live,
): Promise<DeletedOrganization[]> {
  if (ids.length === 0) return [];
  const live = (await lockOrganizationRows(ids, tx)).map((row) => row.id);
  return markOrganizationsDeleted(await keep(live), tx);
}

export async function deleteOrganizations(ids: string[]): Promise<DeletedOrganization[]> {
  if (ids.length === 0) return [];
  return withTransaction((tx) => markDeleted(ids, tx));
}

/**
 * The role `guard` reads is locked to the commit, so a concurrent role change waits or is the one read.
 * `guard` gets `null` when the organization is gone or the person is not a member.
 * Answers who else was a member, read before the mark deletes them.
 */
export async function deleteOrganizationIfRole(
  userId: string,
  organizationId: string,
  guard: (role: string | null) => void | Promise<void>,
): Promise<{ deleted: DeletedOrganization; formerMembers: string[] } | null> {
  return withTransaction(async (tx) => {
    let formerMembers: string[] = [];
    const [deleted] = await markDeleted([organizationId], tx, async (live) => {
      await guard(live.length > 0 ? await lockedMemberRole(userId, organizationId, tx) : null);
      formerMembers = (await memberIdsOf(organizationId, tx)).filter((id) => id !== userId);
      return live;
    });
    return deleted ? { deleted, formerMembers } : null;
  });
}

// So a run ends well within its timeout.
const ORGANIZATIONS_PER_PURGE = 100;

/**
 * The worker's half of a deletion, in batches that each commit. Idempotent: a stopped run resumes,
 * and an organization goes only once every table is drained.
 */
export async function purgeDeletedOrganizations(
  batchSize = BATCH_SIZE,
  limit = ORGANIZATIONS_PER_PURGE,
  maxBatches?: number,
): Promise<number> {
  const ids = await deletedOrganizationIds(limit);
  if (ids.length === 0) return 0;
  const owned = await tablesOwnedByOrganizations();
  let removed = 0;
  for (const id of ids) {
    // One that fails is reported and waits for the next run. The others go on.
    try {
      let drained = true;
      for (const table of owned)
        if (!(await purgeOrganizationRows(id, table, { batchSize }, maxBatches)).exhausted)
          drained = false;
      if (drained && (await deleteDeletedOrganization(id))) removed += 1;
    } catch (error) {
      reportError("an organization was not purged", error, { organizationId: id });
      // Left for a while: one that keeps failing never takes the place of one that would not.
      await markPurgeFailed(id).catch((marking: unknown) =>
        reportError("an organization's failed purge was not marked", marking, {
          organizationId: id,
        }),
      );
    }
  }
  return removed;
}

/**
 * A person's first organization, the onboarding's (ONB-01), in the caller's transaction, the person its
 * one owner. A person holds none until then (decision 0027): no organization is made for them by itself.
 */
export async function createOwnedOrganization(
  userId: string,
  name: string,
  tx: Tx,
): Promise<{ grant: Grant; id: string; name: string }> {
  const person = await lockPersonRow(userId, tx);
  if (!person) throw notFound("User not found", "USER_NOT_FOUND");
  const created = await insertOwnedOrganization(
    userId,
    { name, slug: organizationSlug(name, crypto.randomUUID()) },
    tx,
  );
  await recordAudit(
    {
      grant: created.grant,
      action: "organization.created",
      actor: personActor(person, null),
      targetType: "organization",
      targetId: created.id,
      metadata: { name: created.name },
    },
    tx,
  );
  return created;
}

/**
 * The resend's write, once its email left: a new expiry, counted from now, and its entry.
 * `null` when it was settled or cancelled meanwhile.
 */
export async function refreshInvitation(grant: Grant, id: string, actor: AuditEntry["actor"]) {
  return withTransaction(async (tx) => {
    const refreshed = await refreshInvitationRow(
      grant,
      id,
      new Date(Date.now() + LIMITS.invitationHours * HOUR),
      tx,
    );
    if (!refreshed) return null;
    await recordAudit(
      {
        grant,
        action: "member.invitation_resent",
        actor,
        targetType: "invitation",
        targetId: refreshed.id,
        metadata: { email: refreshed.email },
      },
      tx,
    );
    return refreshed;
  });
}
