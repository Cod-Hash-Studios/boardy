import type { CursorPage } from "@app/types";
import type { ArchiveEntryDTO } from "@app/types/modules/archives/dto";
import { ARCHIVE_DAYS, type ArchivedKind } from "@app/types/modules/archives/enums";
import { DAY } from "@app/utils/time";
import { BY_TIME, decodeCursor, type ListName, pageFrom } from "../../common/cursor";
import { AppError, notFound } from "../../common/errors";
import { reportError } from "../../common/observability";
import { positionOf } from "../../db/keyset";
import { type Executor, type Grant, type Tx, withTransaction } from "../../db/tenant";
import { recordAudit } from "../audit";
import type { Caller } from "../auth";
import {
  type ArchiveEntry,
  type ArchiveEntryInput,
  archivableHook,
  archiveSubscribersHook,
  type PurgeHow,
  type RestoreRefusal,
  type WithinKey,
} from "./kinds";
import {
  deleteEntriesOfSubjects,
  deleteEntriesWithin,
  deleteEntry,
  dueEntries,
  findEntry,
  findEntryOfSubject,
  insertEntry,
  listEntryRows,
  lockEntry,
} from "./queries";

const LIST: ListName = "GET /api/v1/archives";

function subscribersOf(kind: ArchivedKind) {
  return archiveSubscribersHook.get().filter((subscriber) => subscriber.kinds.includes(kind));
}

function ownerOf(kind: ArchivedKind) {
  const owner = archivableHook.get()[kind];
  if (!owner) throw new Error(`No module owns the archived kind "${kind}" (archives/kinds.ts)`);
  return owner;
}

/**
 * Called by the owner of a kind, in its own transaction, once it marked its row archived: the entry
 * that says so, and what follows it (`./kinds.ts`). Its own audit action says who deleted it.
 */
export async function archiveSubject(
  grant: Grant,
  deletedByUserId: string | null,
  input: ArchiveEntryInput,
  tx: Executor,
): Promise<ArchiveEntry> {
  const entry = await insertEntry(
    grant,
    { ...input, deletedByUserId, purgeAfter: new Date(Date.now() + ARCHIVE_DAYS * DAY) },
    tx,
  );
  for (const subscriber of subscribersOf(entry.kind)) await subscriber.archived?.(grant, entry, tx);
  return entry;
}

/** ARC-01, ARC-06: newest first, each with where it was, who deleted it and its days left. */
export async function listArchives(
  caller: Caller,
  { cursor, limit }: { cursor?: string; limit: number },
): Promise<CursorPage<ArchiveEntryDTO>> {
  const rows = await listEntryRows(
    caller.grant,
    decodeCursor(cursor, LIST, {}, BY_TIME),
    limit + 1,
  );
  const now = Date.now();
  return pageFrom(rows, {
    list: LIST,
    limit,
    filters: {},
    positionOf: (row) => positionOf({ at: row.at, sequence: row.sequence }),
    map: (row) => ({
      id: row.id,
      kind: row.kind,
      label: row.label,
      place:
        row.placeKind && row.placeName
          ? { kind: row.placeKind as "project" | "board", name: row.placeName }
          : null,
      holds: row.holds,
      deletedBy: { name: row.deletedByName, agent: null },
      deletedAt: row.deletedAt.toISOString(),
      daysLeft: Math.max(0, Math.ceil((row.purgeAfter.getTime() - now) / DAY)),
    }),
  });
}

/**
 * The entry, locked, back where it was: its followers told, the entry deleted, the restore audited.
 * `null` once done, else why not, nothing written: its kind's refusal, or `bounds` when a follower's
 * `wouldRestore` says so (asked only with `judgeBounds`, before the kind's restore writes).
 */
async function restoreEntry(
  grant: Grant,
  actor: Caller["actor"],
  entry: ArchiveEntry,
  tx: Tx,
  judgeBounds: boolean,
): Promise<RestoreRefusal | "bounds" | null> {
  if (judgeBounds) {
    for (const subscriber of subscribersOf(entry.kind)) {
      if ((await subscriber.wouldRestore?.(grant, entry, tx)) === "bounds") return "bounds";
    }
  }
  const refused = await ownerOf(entry.kind).restore(grant, entry, tx);
  if (refused) return refused;
  for (const subscriber of subscribersOf(entry.kind)) await subscriber.restored?.(grant, entry, tx);
  await deleteEntry(grant, entry.id, tx);
  await recordAudit(
    {
      grant,
      action: "archive_entry.restored",
      actor,
      targetType: "archive_entry",
      targetId: entry.id,
      metadata: { kind: entry.kind, label: entry.label },
    },
    tx,
  );
  return null;
}

/** ARC-02, ARC-03: back where it was, with what it held, unless what held it waits archived too. */
export async function restoreArchived(
  caller: Caller,
  id: string,
): Promise<{ restoredTo: { kind: ArchivedKind; id: string } }> {
  const { grant } = caller;
  return withTransaction(async (tx) => {
    const seen = await findEntry(grant, id, tx);
    if (seen) await ownerOf(seen.kind).hold?.(grant, seen, tx);
    const entry = await lockEntry(grant, id, tx);
    if (!entry)
      throw notFound("Nothing waits in the archives under this id", "ARCHIVE_ENTRY_NOT_FOUND");
    // Its bounds refused by its follower's own throw (`ORGANIZATION_BOUNDS_REACHED`): never asked.
    const refused = await restoreEntry(grant, caller.actor, entry, tx, false);
    // Its row went another way (its project purged): nothing waits to come back.
    if (refused && refused !== "bounds" && "gone" in refused) {
      throw notFound("What this entry held is gone", "ARCHIVE_ENTRY_NOT_FOUND");
    }
    if (refused && refused !== "bounds") {
      throw new AppError(
        `Restore ${refused.heldBy} first: it holds this and waits in the archives too`,
        "ARCHIVE_PARENT_ARCHIVED",
      );
    }
    return { restoredTo: { kind: entry.kind, id: entry.subjectId } };
  });
}

/**
 * A page's batch undoing its caller's own deletion of a zone or a section:
 * the entry of `subjectId` on `pageId` whose deleter is `deletedByUserId`, restored as
 * `restoreArchived` restores it, in the caller's transaction, which already holds what the kind's
 * `hold` takes (the board, then the page). Answers a skip, never a throw: `gone` when no such entry
 * waits, `held` when what holds it waits archived, `bounds` past the organization's bounds, judged
 * before anything is written.
 */
export async function restoreSubject(
  grant: Grant,
  kind: ArchivedKind,
  subjectId: string,
  tx: Tx,
  {
    actor,
    deletedByUserId,
    pageId,
  }: { actor: Caller["actor"]; deletedByUserId: string; pageId: string },
): Promise<"restored" | "gone" | "held" | "bounds"> {
  const seen = await findEntryOfSubject(grant, { kind, subjectId, deletedByUserId, pageId }, tx);
  const entry = seen ? await lockEntry(grant, seen.id, tx) : null;
  if (!entry) return "gone";
  const refused = await restoreEntry(grant, actor, entry, tx, true);
  if (refused === null) return "restored";
  if (refused === "bounds") return "bounds";
  return "gone" in refused ? "gone" : "held";
}

async function purgeEntry(grant: Grant, entry: ArchiveEntry, how: PurgeHow, tx: Executor) {
  for (const subscriber of subscribersOf(entry.kind))
    await subscriber.purged?.(grant, entry, how, tx);
  await ownerOf(entry.kind).purge(grant, entry, how, tx);
  await deleteEntry(grant, entry.id, tx);
}

/** A purged subject's held entries, which could only answer gone, leave with it (its subscriber calls this). */
export async function purgeEntriesWithin(
  grant: Grant,
  holder: { key: WithinKey; id: string },
  tx: Executor,
): Promise<void> {
  await deleteEntriesWithin(grant, holder, tx);
}

/** ARC-04: a person who is `owner` or `admin` deletes for good, at once, from every version too. */
export async function purgeArchived(caller: Caller, id: string): Promise<void> {
  const { grant } = caller;
  await withTransaction(async (tx) => {
    const entry = await lockEntry(grant, id, tx);
    if (!entry)
      throw notFound("Nothing waits in the archives under this id", "ARCHIVE_ENTRY_NOT_FOUND");
    await purgeEntry(grant, entry, "erase", tx);
    await recordAudit(
      {
        grant,
        action: "archive_entry.purged",
        actor: caller.actor,
        targetType: "archive_entry",
        targetId: entry.id,
        metadata: { kind: entry.kind, label: entry.label },
      },
      tx,
    );
  });
}

const PURGE_BATCH = 50;

/**
 * ARC-07, daily: each entry past its 30 days leaves the archives, one transaction an entry, so a run
 * stopped half-way leaves what remains to the next. An entry that fails is reported and passed over,
 * never blocking those after it; one a restore holds is left for the next run. Answers how many left.
 */
export async function purgeExpiredArchives(now = new Date()): Promise<number> {
  let purged = 0;
  let after: string | null = null;
  for (;;) {
    const due = await dueEntries(now, PURGE_BATCH, after);
    for (const { id, grant } of due) {
      try {
        const done = await withTransaction(async (tx) => {
          const entry = await lockEntry(grant, id, tx, true);
          if (!entry) return false;
          await purgeEntry(grant, entry, "expire", tx);
          return true;
        });
        if (done) purged++;
      } catch (error) {
        reportError("an archive entry past its 30 days was not purged", error);
      }
    }
    const last = due.at(-1);
    if (!last || due.length < PURGE_BATCH) return purged;
    after = last.id;
  }
}

/**
 * What a version's restore brought back leaves the archives (HIS-04): the entries of the subjects
 * named, in the restore's transaction, which holds their rows. Nothing of theirs is restored here:
 * the restore wrote each row as the version held it.
 */
export async function forgetArchived(
  grant: Grant,
  subjectIds: readonly string[],
  tx: Executor,
): Promise<void> {
  await deleteEntriesOfSubjects(grant, subjectIds, tx);
}
