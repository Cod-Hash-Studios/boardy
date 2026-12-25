import { MINUTE, SECOND } from "@app/utils/time";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { log } from "../common/logger";
import { MigrationRefusedError, type MigratorDb } from "./migrator";
import { rawRows } from "./returning";
import type { ResolvedSsl } from "./ssl";

/**
 * The bound of each statement of the migrator's session. A concurrent index
 * build runs under it alone, since no lock timeout bounds it
 * (`applyPending()`). Above the application's longest transaction, a minute
 * idle and then a 30 s statement (`db/pool.ts`), so a build outlasts every
 * request it waits for. A session left open by hand fails the deploy instead
 * of stalling it.
 */
export const MIGRATION_STATEMENT_TIMEOUT_MS = 2 * MINUTE;

/** Arbitrary, shared by every replica. */
const MIGRATION_LOCK_ID = 4_308_211_907;

/** How often a replica waiting for its peer tries the lock again. */
const MIGRATION_LOCK_POLL_MS = SECOND;

/** The migrator's one session, which holds the advisory lock. */
export interface MigrationSession {
  db: MigratorDb;
  /** The driver, for the grants. Refused, like `db`, once the session closed. */
  readonly sql: postgres.Sql;
  end: () => Promise<void>;
}

/**
 * One connection, never recycled: the advisory lock is the session's, and
 * postgres.js would otherwise replace it after 30 to 60 minutes, silently,
 * with one that holds nothing. A connection that closes anyway, the network's
 * or the server's doing, makes every later statement throw, so no statement
 * runs on a session that lost the lock.
 */
export function openMigrationSession({
  url,
  ssl,
  applicationName,
  statementTimeoutMs = MIGRATION_STATEMENT_TIMEOUT_MS,
}: {
  url: string;
  ssl: ResolvedSsl;
  applicationName: string;
  statementTimeoutMs?: number;
}): MigrationSession {
  let closed = false;
  const client = postgres(url, {
    max: 1,
    max_lifetime: 0,
    idle_timeout: 0,
    connect_timeout: 10,
    prepare: false,
    ssl,
    // A startup parameter, so it is the session's from its first statement.
    connection: { application_name: applicationName, statement_timeout: statementTimeoutMs },
    // Otherwise postgres-js prints each notice as a raw object.
    onnotice: (notice) =>
      log.debug("postgres notice", { code: notice.code, notice: notice.message }),
    onclose: () => {
      closed = true;
    },
  });
  const inner = drizzle(client);
  const open = () => {
    if (closed)
      throw new MigrationRefusedError(
        "The migrator's connection closed, and its advisory lock with it: another replica may be migrating. Nothing more is applied; the next boot resumes.",
      );
  };
  return {
    db: {
      execute: async (query) => {
        open();
        return await inner.execute(query);
      },
      transaction: async (run) => {
        open();
        return await inner.transaction(run);
      },
    },
    get sql() {
      open();
      return client;
    },
    // Bounded: postgres.js waits forever for a query a closed connection lost.
    end: () => client.end({ timeout: 1 }),
  };
}

/**
 * Runs `work` holding the advisory lock that serialises replicas starting
 * together, which would otherwise run the same `CREATE TABLE`. A replica
 * waiting for its peer tries again between pauses, unbounded, since the
 * peer's statements are bounded. It never waits in `pg_advisory_lock()`,
 * whose statement holds a snapshot: the peer's concurrent index build waits
 * for that snapshot, and Postgres ends the build as a deadlock.
 */
export async function withMigrationLock<T>(
  session: MigrationSession,
  work: () => Promise<T>,
  { pollMs = MIGRATION_LOCK_POLL_MS }: { pollMs?: number } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const [row] = rawRows<{ held: boolean }>(
      await session.db.execute(sql`select pg_try_advisory_lock(${MIGRATION_LOCK_ID}) as held`),
    );
    if (row?.held) break;
    if (attempt === 1) log.info("waiting for another replica's migration");
    await Bun.sleep(pollMs);
  }
  try {
    return await work();
  } finally {
    // Swallowed so it never hides the real cause. Ending the session
    // releases the lock anyway.
    try {
      await session.db.execute(sql`select pg_advisory_unlock(${MIGRATION_LOCK_ID})`);
    } catch {}
  }
}
