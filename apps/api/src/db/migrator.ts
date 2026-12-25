import { SECOND } from "@app/utils/time";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { log } from "../common/logger";
import {
  classifyHistory,
  type ExecutesSql,
  journalEntries,
  NO_TRANSACTION,
  recordedMigrations,
} from "./migration-journal";
import { rawRows } from "./returning";
import { isContention, sqlstateOf } from "./sqlstate";

/**
 * The `lock_timeout` of each migration's transaction. A DDL waiting for its
 * lock queues every later statement on the table, so it gives up instead of
 * stalling requests. It is below the application's `lock_timeout`, so the
 * queued requests outlive it.
 *
 * A file outside a transaction runs without it: a concurrent index build
 * takes no lock that queues a request, and it waits for every older
 * transaction, which a lock timeout would abort. The session's statement
 * timeout bounds it (`MIGRATION_STATEMENT_TIMEOUT_MS`, `db/migration-session.ts`).
 */
export const MIGRATION_LOCK_TIMEOUT_MS = 5 * SECOND;

/** Attempts at a migration whose lock wait timed out, a pause growing by `pauseMs` between them. */
export const MIGRATION_ATTEMPTS = 5;

/**
 * Retries while Postgres aborts the migration for a lock, since the blocking
 * transaction may have ended. Past `attempts` the deploy fails rather than
 * waiting forever. Each migration commits alone, so a retry resumes.
 */
export async function retryOnContention<T>(
  run: () => Promise<T>,
  { attempts = MIGRATION_ATTEMPTS, pauseMs = SECOND }: { attempts?: number; pauseMs?: number } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!isContention(error) || attempt >= attempts) throw error;
      log.warn("migration aborted for a lock, retrying", {
        attempt,
        attempts,
        sqlstate: sqlstateOf(error),
        retryInMs: attempt * pauseMs,
      });
      await Bun.sleep(attempt * pauseMs);
    }
  }
}

/** A database the migrator will not touch. The message says why and what to check. */
export class MigrationRefusedError extends Error {
  override name = "MigrationRefusedError";
}

/** A database the applier runs a migration's statements on, each in a transaction of its own. */
export interface MigratorDb extends ExecutesSql {
  transaction: <T>(run: (tx: ExecutesSql) => Promise<T>) => Promise<T>;
}

/**
 * A failed or killed concurrent build's debris: an invalid index, which
 * Postgres keeps unused but maintained, in `public`, the one schema our
 * migrations change (pg-boss builds and rebuilds its own in `pgboss`, in the
 * background), and no longer building, as `pg_stat_progress_create_index`
 * shows a build to the owner's role.
 */
async function failedBuilds(db: ExecutesSql): Promise<string[]> {
  const rows = rawRows<{ name: string }>(
    await db.execute(sql`
      select format('%I.%I', n.nspname, c.relname) as name
      from pg_index i
      join pg_class c on c.oid = i.indexrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and not i.indisvalid
        and not exists (
          select 1 from pg_stat_progress_create_index p
          where p.index_relid = i.indexrelid
            and p.datid = (select oid from pg_database where datname = current_database())
        )
      order by 1
    `),
  );
  return rows.map((row) => row.name);
}

async function dropFailedBuilds(db: ExecutesSql): Promise<void> {
  for (const name of await failedBuilds(db))
    await db.execute(sql.raw(`drop index concurrently if exists ${name}`));
}

/**
 * Runs a `NO_TRANSACTION` file and records it only if it left no failed
 * build. `IF NOT EXISTS` would take a failed build's index for built, so old
 * debris is dropped first. A build another session runs on the same table
 * holds the table's lock to its end, or Postgres ends one of the two as a
 * deadlock, so the check after the statement meets no build still running.
 */
async function applyOutsideTransaction(
  db: ExecutesSql,
  statements: string[],
  record: ReturnType<typeof sql>,
): Promise<void> {
  await dropFailedBuilds(db);
  try {
    for (const statement of statements) await db.execute(sql.raw(statement));
  } catch (error) {
    // An invalid unique index still refuses writes, so drop it now if we can.
    // A failed drop never hides the original error.
    await dropFailedBuilds(db).catch((dropError: unknown) =>
      log.warn("an invalid index could not be dropped: the next run drops it", {
        sqlstate: sqlstateOf(dropError),
      }),
    );
    throw error;
  }
  const left = await failedBuilds(db);
  if (left.length > 0)
    throw new MigrationRefusedError(
      `Invalid index(es) after the migration's statements: ${left.join(", ")}. The migration is not recorded; the next run drops them and builds again.`,
    );
  await db.execute(record);
}

/**
 * Applies unrecorded migrations in journal order, each in its own transaction
 * with its Drizzle history row. Unlike Drizzle's migrator, it matches files by
 * `when`, so a file merged after a later one still runs.
 *
 * A `NO_TRANSACTION` file must hold one statement, or it is refused.
 */
export async function applyPending(
  db: MigratorDb,
  folder: string,
  { lockTimeoutMs = MIGRATION_LOCK_TIMEOUT_MS }: { lockTimeoutMs?: number } = {},
): Promise<void> {
  await db.execute(sql`create schema if not exists "drizzle"`);
  await db.execute(
    sql`create table if not exists "drizzle"."__drizzle_migrations" (id serial primary key, hash text not null, created_at bigint)`,
  );
  const recorded = await recordedMigrations(db);
  const tags = (await journalEntries(folder)).map((entry) => entry.tag);
  for (const [index, migration] of readMigrationFiles({ migrationsFolder: folder }).entries()) {
    if (recorded.has(String(migration.folderMillis))) continue;
    const record = sql`insert into "drizzle"."__drizzle_migrations" ("hash", "created_at") values (${migration.hash}, ${migration.folderMillis})`;
    if (migration.sql[0]?.trimStart().startsWith(NO_TRANSACTION)) {
      if (migration.sql.filter((statement) => statement.trim() !== "").length > 1)
        throw new MigrationRefusedError(
          `${tags[index]} runs outside a transaction and holds more than one statement: a failure would leave it half applied, so write one file per statement`,
        );
      await applyOutsideTransaction(db, migration.sql, record);
    } else {
      await db.transaction(async (tx) => {
        // The transaction's own, so it holds on any connection and ends with it.
        await tx.execute(sql`select set_config('lock_timeout', ${String(lockTimeoutMs)}, true)`);
        for (const statement of migration.sql) await tx.execute(sql.raw(statement));
        await tx.execute(record);
      });
    }
    log.info("migration applied", { migration: tags[index] ?? String(migration.folderMillis) });
  }
}

export interface MigrateInput {
  db: MigratorDb;
  folder: string;
  /** `ALLOW_FOREIGN_DATABASE=1`: adopt a database this application did not create. */
  allowForeignHistory: boolean;
  /** Creates or migrates pg-boss's schema. */
  migrateJobs: () => Promise<void>;
  /** `MIGRATION_LOCK_TIMEOUT_MS` unless a test shortens it. */
  lockTimeoutMs?: number;
}

/** `ahead`: a later release migrated the database, so nothing was applied and this build runs on it. */
export type MigrationOutcome = "migrated" | "ahead";

/**
 * Migrates the database and the queue's schema, by its history:
 *
 * - `foreign`: refused unless adopted. Port 5432 is shared by most local
 *   Postgres instances, so pointing at another product's database is easy.
 * - `newer`: nothing applied, so a rollback or an old replica still boots.
 * - `current` or `older`: migrated.
 */
export async function migrateDatabase(input: MigrateInput): Promise<MigrationOutcome> {
  const entries = await journalEntries(input.folder);
  if (!input.allowForeignHistory) await refuseTablesWithoutHistory(input.db);

  const history = classifyHistory(entries, await recordedMigrations(input.db));
  if (history.state === "foreign" && !input.allowForeignHistory) {
    throw new MigrationRefusedError(
      [
        `This database records ${history.unknown.length} migration(s) this application's journal does not know, not all after its own.`,
        "",
        "It belongs to a different Drizzle project, or it ran a migration this",
        "build's history never had. Check DATABASE_URL.",
        "",
        "Set ALLOW_FOREIGN_DATABASE=1 to adopt it deliberately.",
      ].join("\n"),
    );
  }
  if (history.state === "newer") {
    log.warn("the database is ahead of this build: a later release migrated it; nothing applied", {
      laterMigrations: history.unknown.length,
    });
    return "ahead";
  }

  await applyPending(input.db, input.folder, { lockTimeoutMs: input.lockTimeoutMs });
  await input.migrateJobs();
  return "migrated";
}

/**
 * Refuses tables in `public` with no history: a baseline on top would mix two
 * schemas. Extension-owned tables (`deptype = 'e'`), such as postgis's
 * `spatial_ref_sys`, do not count.
 */
async function refuseTablesWithoutHistory(db: ExecutesSql): Promise<void> {
  const tables = rawRows(
    await db.execute(sql`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and not exists (
          select 1 from pg_depend d
          where d.objid = c.oid and d.deptype = 'e'
        )
    `),
  );
  if (tables.length === 0 || (await recordedMigrations(db)).size > 0) return;
  throw new MigrationRefusedError(
    [
      `This database already has ${tables.length} table(s) and no migration history.`,
      "",
      "It was not created by this application. Applying the baseline would",
      "interleave two schemas in one database — check DATABASE_URL, and in",
      "particular that its port matches POSTGRES_HOST_PORT.",
      "",
      "Set ALLOW_FOREIGN_DATABASE=1 to adopt it deliberately.",
    ].join("\n"),
  );
}
