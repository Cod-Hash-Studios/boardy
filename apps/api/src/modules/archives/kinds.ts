import type { ArchivedKind } from "@app/types/modules/archives/enums";
import { defineHook } from "../../common/hooks";
import type { Executor, Grant } from "../../db/tenant";

/** The 30 days past (the job), or a person deleting for good, which erases it from every version too. */
export type PurgeHow = "expire" | "erase";

/**
 * What an entry's `within` names its holders by, each an id: the project, the board and the page
 * holding a board, a page, a zone or a section, so their purge takes it (`deleteEntriesWithin`).
 */
export type WithinKey = "projectId" | "boardId" | "pageId";

/** What an owner records when it archives a row: what it was, and where. */
export interface ArchiveEntryInput {
  kind: ArchivedKind;
  subjectId: string;
  label: string;
  place: { kind: "project" | "board"; name: string } | null;
  holds: number | null;
  within: Record<string, unknown>;
}

export interface ArchiveEntry extends ArchiveEntryInput {
  id: string;
  organizationId: string;
}

/** What a restore answers besides done: what holds it waits archived (ARC-03), or its row is gone. */
export type RestoreRefusal = { heldBy: string } | { gone: true };

/** One owner a kind: `projects` (project), `boards` (board, page, zone, section), `screens` (screen). */
export interface ArchivableKind {
  /**
   * Locks, before the entry, the rows its restore changes besides its own (a page's board, whose tabs
   * and bound it reads), down the lock ranks (`db/tables.ts`): the entry ranks after them.
   */
  hold?(grant: Grant, entry: ArchiveEntry, tx: Executor): Promise<void>;
  /** Clears its own row's mark, or answers why not. */
  restore(grant: Grant, entry: ArchiveEntry, tx: Executor): Promise<RestoreRefusal | null>;
  /** Deletes its own rows. */
  purge(grant: Grant, entry: ArchiveEntry, how: PurgeHow, tx: Executor): Promise<void>;
}

/** What follows a kind: what a project or a board holds, its shares, its versions' erasure. */
export interface ArchiveSubscriber {
  kinds: readonly ArchivedKind[];
  archived?(grant: Grant, entry: ArchiveEntry, tx: Executor): Promise<void>;
  restored?(grant: Grant, entry: ArchiveEntry, tx: Executor): Promise<void>;
  /**
   * Whether `restored` would pass the organization's bounds, judged before anything is written and
   * held until the transaction ends: asked by `restoreSubject` alone, whose caller skips the restore
   * on `bounds` where the archives' route refuses it.
   */
  wouldRestore?(grant: Grant, entry: ArchiveEntry, tx: Executor): Promise<"ok" | "bounds">;
  purged?(grant: Grant, entry: ArchiveEntry, how: PurgeHow, tx: Executor): Promise<void>;
}

/** Declared here, filled by the modules above `archives`, which it imports none of. */
export const archivableHook =
  defineHook<Partial<Record<ArchivedKind, ArchivableKind>>>("archives.kinds");
export const archiveSubscribersHook =
  defineHook<readonly ArchiveSubscriber[]>("archives.subscribers");
