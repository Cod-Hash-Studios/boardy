import type { ArchivedKind } from "@app/types/modules/archives/enums";
import { eq, gt, gte, inArray, lte, sql } from "drizzle-orm";
import { newestFirst } from "../../db/keyset";
import { one, oneOrNull } from "../../db/returning";
import { user } from "../../db/schema/auth";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  locked,
  scoped,
  scopedValues,
} from "../../db/tenant";
import type { ArchiveEntry, ArchiveEntryInput, WithinKey } from "./kinds";
import { archiveEntries } from "./schema";

declare module "../../db/tenant" {
  interface GrantReasons {
    "archives-purge": "the daily purge read the entry's organization from its own row (dueEntries)";
  }
  interface CrossTenantReasons {
    "archives-purge": {
      kind: "retention";
      why: "the daily purge finds the archive entries past their 30 days in every organization";
    };
  }
}

const ORDER = newestFirst(archiveEntries.deletedAt, archiveEntries.position);

export async function listEntryRows(
  grant: Grant,
  after: string[] | null,
  take: number,
  tx: Executor = executor(),
) {
  return tx
    .select({
      id: archiveEntries.id,
      kind: archiveEntries.kind,
      label: archiveEntries.label,
      placeKind: archiveEntries.placeKind,
      placeName: archiveEntries.placeName,
      holds: archiveEntries.holds,
      deletedAt: archiveEntries.deletedAt,
      purgeAfter: archiveEntries.purgeAfter,
      deletedByName: user.name,
      at: ORDER.keys.at,
      sequence: ORDER.keys.sequence,
    })
    .from(archiveEntries)
    .leftJoin(user, eq(user.id, archiveEntries.deletedByUserId))
    .where(scoped(archiveEntries, grant, ORDER.after(after)))
    .orderBy(...ORDER.orderBy)
    .limit(take);
}

function toEntry(row: typeof archiveEntries.$inferSelect): ArchiveEntry {
  return {
    id: row.id,
    organizationId: row.organizationId,
    kind: row.kind,
    subjectId: row.subjectId,
    label: row.label,
    place:
      row.placeKind && row.placeName
        ? { kind: row.placeKind as "project" | "board", name: row.placeName }
        : null,
    holds: row.holds,
    within: row.within,
  };
}

/** An entry read without its lock, for what its kind locks before it (`restoreArchived`). */
export async function findEntry(
  grant: Grant,
  id: string,
  tx: Executor,
): Promise<ArchiveEntry | null> {
  const row = await oneOrNull(
    tx
      .select()
      .from(archiveEntries)
      .where(scoped(archiveEntries, grant, eq(archiveEntries.id, id)))
      .limit(1),
  );
  return row ? toEntry(row) : null;
}

/** The entry of a subject a person deleted, where its `within` says it was, unlocked as `findEntry`. */
export async function findEntryOfSubject(
  grant: Grant,
  subject: { kind: ArchivedKind; subjectId: string; deletedByUserId: string; pageId: string },
  tx: Executor,
): Promise<ArchiveEntry | null> {
  const row = await oneOrNull(
    tx
      .select()
      .from(archiveEntries)
      .where(
        scoped(
          archiveEntries,
          grant,
          eq(archiveEntries.kind, subject.kind),
          eq(archiveEntries.subjectId, subject.subjectId),
          eq(archiveEntries.deletedByUserId, subject.deletedByUserId),
          sql`${archiveEntries.within} ->> 'pageId' = ${subject.pageId}`,
        ),
      )
      .limit(1),
  );
  return row ? toEntry(row) : null;
}

/** Locked, `skip locked` for the job, so a restore and the purge never take one entry both. */
export async function lockEntry(
  grant: Grant,
  id: string,
  tx: Executor,
  skipLocked = false,
): Promise<ArchiveEntry | null> {
  const row = await oneOrNull(
    locked(
      archiveEntries,
      tx
        .select()
        .from(archiveEntries)
        .where(scoped(archiveEntries, grant, eq(archiveEntries.id, id)))
        .limit(1),
      { skipLocked },
    ),
  );
  return row ? toEntry(row) : null;
}

export async function insertEntry(
  grant: Grant,
  input: ArchiveEntryInput & { deletedByUserId: string | null; purgeAfter: Date },
  tx: Executor,
): Promise<ArchiveEntry> {
  const row = await one(
    tx
      .insert(archiveEntries)
      .values(
        scopedValues(grant, {
          kind: input.kind,
          subjectId: input.subjectId,
          label: input.label,
          placeKind: input.place?.kind ?? null,
          placeName: input.place?.name ?? null,
          holds: input.holds,
          within: input.within,
          deletedByUserId: input.deletedByUserId,
          purgeAfter: input.purgeAfter,
        }),
      )
      .returning(),
    "an insert answers its row",
  );
  return toEntry(row);
}

/**
 * The entries a purged subject held, by the id their `within` names it by: they could only answer
 * gone. Deleted without `locked()`, as a share is: the entry ranks after the rows its owner locks.
 */
export async function deleteEntriesWithin(
  grant: Grant,
  holder: { key: WithinKey; id: string },
  tx: Executor,
): Promise<void> {
  await tx
    .delete(archiveEntries)
    .where(
      scoped(archiveEntries, grant, sql`${archiveEntries.within} ->> ${holder.key} = ${holder.id}`),
    );
}

/** What waits in the archives and went to another page with what holds it: its entries follow. */
export async function sendEntriesToPage(
  grant: Grant,
  subjectIds: readonly string[],
  pageId: string,
  tx: Executor,
): Promise<void> {
  if (subjectIds.length === 0) return;
  await tx
    .update(archiveEntries)
    .set({
      within: sql`jsonb_set(${archiveEntries.within}, '{pageId}', to_jsonb(${pageId}::text))`,
    })
    .where(scoped(archiveEntries, grant, inArray(archiveEntries.subjectId, [...subjectIds])));
}

/** What a board sent to the archives since a moment and still waits there. */
export async function archivedOfBoard(
  grant: Grant,
  boardId: string,
  since: Date,
  tx: Executor = executor(),
): Promise<{ kind: ArchivedKind; name: string }[]> {
  return tx
    .select({ kind: archiveEntries.kind, name: archiveEntries.label })
    .from(archiveEntries)
    .where(
      scoped(
        archiveEntries,
        grant,
        gte(archiveEntries.deletedAt, since),
        sql`${archiveEntries.within} ->> 'boardId' = ${boardId}`,
      ),
    );
}

/** The entries of the subjects named, whatever their kind: each is back on its board. */
export async function deleteEntriesOfSubjects(
  grant: Grant,
  subjectIds: readonly string[],
  tx: Executor,
): Promise<void> {
  if (subjectIds.length === 0) return;
  await tx
    .delete(archiveEntries)
    .where(scoped(archiveEntries, grant, inArray(archiveEntries.subjectId, [...subjectIds])));
}

export async function deleteEntry(grant: Grant, id: string, tx: Executor): Promise<void> {
  await tx.delete(archiveEntries).where(scoped(archiveEntries, grant, eq(archiveEntries.id, id)));
}

/** The entries whose 30 days are past, a batch at a time, with their organization. */
export async function dueEntries(
  now: Date,
  limit: number,
  after: string | null,
  tx: Executor = executor(),
): Promise<{ id: string; grant: Grant }[]> {
  const rows = await tx
    .select({ id: archiveEntries.id, organizationId: archiveEntries.organizationId })
    .from(archiveEntries)
    .where(
      crossTenant(
        "archives-purge",
        lte(archiveEntries.purgeAfter, now),
        after === null ? undefined : gt(archiveEntries.id, after),
      ),
    )
    .orderBy(archiveEntries.id)
    .limit(limit);
  return rows.map((row) => ({
    id: row.id,
    grant: grantAccess(row.organizationId, "archives-purge"),
  }));
}
