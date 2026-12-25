import { resolve } from "node:path";
import { type SQL, sql } from "drizzle-orm";
import { rawRows } from "./returning";

/**
 * The migrations a build carries and those a database records, read by the
 * migrator and the worker's schema gate alike.
 *
 * A migration is matched by its journal `when`, stored as `created_at`. The
 * stored hash changes with the file's whitespace, the `when` never.
 */

/**
 * Resolved from the working directory (`apps/api` in dev and in the
 * container), not from this file, because the production image runs a bundle.
 */
export const MIGRATIONS_FOLDER = resolve(process.cwd(), "drizzle");

/**
 * The first line of a migration that runs outside a transaction, such as
 * `CREATE INDEX CONCURRENTLY`. Such a file holds one statement, so a failure
 * leaves nothing half done.
 */
export const NO_TRANSACTION = "-- migrate:up transaction:false";

export interface JournalEntry {
  tag: string;
  when: number;
}

export async function journalEntries(folder = MIGRATIONS_FOLDER): Promise<JournalEntry[]> {
  const journal = (await Bun.file(`${folder}/meta/_journal.json`).json()) as {
    entries?: JournalEntry[];
  };
  return journal.entries ?? [];
}

/** Any Drizzle database or transaction. */
export interface ExecutesSql {
  execute: (query: SQL) => PromiseLike<readonly object[]>;
}

/**
 * The recorded `created_at` values. The table's absence is queried rather
 * than caught, so a lost connection is an error, not an empty history.
 */
export async function recordedMigrations(db: ExecutesSql): Promise<Set<string>> {
  const [table] = rawRows<{ name: unknown }>(
    await db.execute(sql`select to_regclass('drizzle.__drizzle_migrations') as name`),
  );
  if (!table?.name) return new Set();
  const rows = rawRows<{ created_at: unknown }>(
    await db.execute(sql`select created_at from drizzle.__drizzle_migrations`),
  );
  return new Set(rows.map((row) => String(row.created_at)));
}

/**
 * Where a database's history stands against a build's journal.
 *
 * - `current`: the same migrations.
 * - `older`: some journal entries are not applied yet.
 * - `newer`: a later release migrated it. This build still runs, as every
 *   migration lets the release before it run (a rollback, a rolling deploy).
 * - `foreign`: an unknown migration sits among known ones, so the history
 *   is another project's or an unmerged branch's.
 */
export type HistoryState = "current" | "older" | "newer" | "foreign";

export interface MigrationHistory {
  state: HistoryState;
  /** In journal order. */
  missing: JournalEntry[];
  /** Recorded values the journal does not know, ascending. */
  unknown: string[];
}

/** The one reading of a history, for the migrator and the schema gate alike. */
export function classifyHistory(entries: JournalEntry[], recorded: Set<string>): MigrationHistory {
  const known = new Set(entries.map((entry) => String(entry.when)));
  const missing = entries.filter((entry) => !recorded.has(String(entry.when)));
  const unknown = [...recorded]
    .filter((when) => !known.has(when))
    .sort((a, b) => Number(a) - Number(b));
  const last = entries.at(-1)?.when;

  let state: HistoryState;
  if (unknown.length === 0) state = missing.length === 0 ? "current" : "older";
  else if (
    missing.length === 0 &&
    last !== undefined &&
    unknown.every((when) => Number(when) > last)
  )
    state = "newer";
  else state = "foreign";
  return { state, missing, unknown };
}
