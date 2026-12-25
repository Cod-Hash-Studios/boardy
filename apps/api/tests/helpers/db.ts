/**
 * The database the API tests run on, in place of `src/db/client` (`setup.ts`).
 * It is real Postgres built from the committed migrations, not the schema
 * files, so tests see what a deployment gets.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { WAKE_JOBS } from "@app/types";
import { getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres, { type TransactionSql } from "postgres";
import type { Database, Listener } from "../../src/db/client";
import { applyPending } from "../../src/db/migrator";
import { applicationPoolOptions } from "../../src/db/pool";
import { rawRows } from "../../src/db/returning";
import * as schema from "../../src/db/schema";
import { JOBS_SCHEMA, type JobsConnection, migrateJobs } from "../../src/integrations/pg-boss";

/** `TEST_DATABASE_URL`, or the worker's own clone of it in a parallel run. */
function postgresUrl(): string {
  const base = process.env.TEST_DATABASE_URL;
  if (!base)
    throw new Error(
      "The API suite runs on Postgres: run it through `bun run test` (apps/api/scripts/test-postgres.ts), which prepares TEST_DATABASE_URL",
    );
  const worker = process.env.BUN_TEST_WORKER_ID;
  if (!process.env.TEST_DATABASE_WORKERS) return base;
  if (!worker) throw new Error("A run on the workers' databases needs Bun's BUN_TEST_WORKER_ID");
  const url = new URL(base);
  url.pathname = url.pathname.replace(/_test$/, `_w${worker}_test`);
  return url.toString();
}

export const POSTGRES_URL = postgresUrl();

if (!new URL(POSTGRES_URL).pathname.endsWith("_test")) {
  throw new Error(
    `TEST_DATABASE_URL must name a database ending in _test: the suite empties it (${new URL(POSTGRES_URL).pathname})`,
  );
}

const postgresClient = postgres(POSTGRES_URL, {
  ...applicationPoolOptions({ applicationName: "api-tests", max: 10, ssl: false }),
  // The suite's own `drop schema if exists` would print each "skipping" notice as a raw object.
  onnotice: () => undefined,
});

/**
 * A statement counts only inside the async context of `countStatements()`.
 * A timer's ping or another test's work running beside it does not count.
 */
const counting = new AsyncLocalStorage<{ statements: number }>();
const counter = {
  logQuery: () => {
    const window = counting.getStore();
    if (window) window.statements++;
  },
};

export const db: Database = drizzle(postgresClient, { logger: counter });

/** How many statements ran during `work`, to catch a query per row. */
export async function countStatements(work: () => Promise<unknown>): Promise<number> {
  const window = { statements: 0 };
  await counting.run(window, work);
  return window.statements;
}

function secondConnection(): ReturnType<typeof postgres> {
  return postgres(POSTGRES_URL, { max: 1, onnotice: () => undefined });
}

/** `begin` and `reserve` are typed away so a test holds a lock only through `whileLocked()`. */
export type PlainConnection = ReturnType<typeof postgres> & { begin: never; reserve: never };

/** A one-connection client on `url`, which the test ends. */
export function plainConnection(
  url: string = POSTGRES_URL,
  options: postgres.Options<Record<string, postgres.PostgresType>> = {},
): PlainConnection {
  return postgres(url, { max: 1, onnotice: () => undefined, ...options }) as PlainConnection;
}

/** For a statement the application's role may not run, such as a grant. The test ends it. */
export function ownerConnection(): PlainConnection {
  return plainConnection();
}

export type { TransactionSql };

async function lockWaiters(): Promise<number> {
  const [row] = rawRows<{ waiting: number }>(
    await db.execute(
      sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
    ),
  );
  return row?.waiting ?? 0;
}

type Answered<C> = C extends readonly Promise<unknown>[]
  ? { [K in keyof C]: Awaited<C[K]> }
  : Awaited<C>;

export interface RaceOptions {
  /**
   * How many statements must wait on the held lock before it is released.
   * `0` asserts the opposite: the contenders finish without waiting, as a read that skips locked rows does.
   */
  waiters: number;
  /** Runs once the contenders wait, before the holder commits. */
  meanwhile?: (tx: TransactionSql) => Promise<unknown>;
  timeoutMs?: number;
}

/**
 * Runs a real race: `hold` locks rows on a second connection, `contenders`
 * start, and the lock is released once `waiters` statements wait on it.
 * It throws if a contender settles before that count, so a race test cannot pass without racing.
 *
 * This is the only way a test holds a lock.
 */
export async function whileLocked<C extends Promise<unknown> | readonly Promise<unknown>[]>(
  hold: (tx: TransactionSql) => Promise<unknown>,
  contenders: () => C,
  { waiters, meanwhile, timeoutMs = 10_000 }: RaceOptions,
): Promise<Answered<C>> {
  const other = secondConnection();
  let started: C | undefined;
  try {
    await other.begin(async (tx) => {
      await hold(tx);
      started = contenders();
      const list: readonly Promise<unknown>[] = Array.isArray(started)
        ? started
        : [started as Promise<unknown>];
      let settled: { failed: boolean; cause: unknown } | null = null;
      for (const contender of list)
        contender.then(
          () => {
            settled ??= { failed: false, cause: null };
          },
          (cause: unknown) => {
            settled ??= { failed: true, cause };
          },
        );
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const waiting = await lockWaiters();
        // Read after the count: a contender that settled meanwhile is seen.
        const ended = settled as { failed: boolean; cause: unknown } | null;
        if (waiters === 0) {
          if (waiting > 0)
            throw new Error("a contender waits on the held lock, which it was to skip");
          if ((await Promise.race([Promise.allSettled(list), Bun.sleep(25)])) !== undefined) break;
        } else {
          if (waiting >= waiters) break;
          if (ended)
            throw new Error(
              ended.failed
                ? `a contender failed before ${waiters} waited on the held lock`
                : `a contender ended before ${waiters} waited on the held lock: the test raced nothing`,
              { cause: ended.cause },
            );
          await Bun.sleep(25);
        }
        if (Date.now() > deadline)
          throw new Error(
            waiters === 0
              ? `the contenders did not end within ${timeoutMs} ms beside the held lock`
              : `${waiters} never waited on the held lock within ${timeoutMs} ms (${waiting} did)`,
          );
      }
      await meanwhile?.(tx);
    });
  } finally {
    await other.end();
  }
  if (started === undefined) throw new Error("the contenders never started");
  return (Array.isArray(started) ? Promise.all(started) : started) as unknown as Promise<
    Answered<C>
  >;
}

/** The worker's pg-boss connects to the same database as `db`. */
export function jobsConnection(): JobsConnection {
  return { connectionString: POSTGRES_URL, ssl: false, applicationName: "api-tests-jobs", max: 3 };
}

export const migrationsFolder = new URL("../../drizzle", import.meta.url).pathname;

export async function applyMigrations(folder: string): Promise<void> {
  await applyPending(db, folder);
}

export async function migrateTestDb(): Promise<void> {
  // A worker's database is a clone the runner already migrated.
  if (process.env.TEST_DATABASE_WORKERS) return;
  // Start from an empty schema, as a new deployment would.
  await postgresClient.unsafe(
    `drop schema if exists drizzle cascade; drop schema if exists ${JOBS_SCHEMA} cascade; drop schema public cascade; create schema public;`,
  );
  await applyMigrations(migrationsFolder);
  // The queue's schema, as `db/migrate.ts` applies it, with the wake queues a drain always uses.
  await migrateJobs(jobsConnection(), [], WAKE_JOBS);
}

/** Read from the schema, so a new table is wiped with no change here. */
const tableNames = Object.values(schema)
  .filter((value) => is(value, PgTable))
  .map((table) => getTableName(table as PgTable));

/** pg-boss's tables that hold a run's rows. Its queues and schema version stay. */
const JOB_STATE = ["job", "job_dependency", "schedule", "subscription", "warning"];

/**
 * Deletes rows only from tables that hold some, since `truncate` rewrites every
 * table and index it names and most are empty. Foreign keys are off
 * (`session_replication_role`, which needs a superuser), so table order does not matter.
 */
const RESET = `do $reset$
declare
  name text;
  dirty boolean;
  owned regclass;
begin
  perform set_config('session_replication_role', 'replica', true);
  foreach name in array array[${tableNames.map((name) => `'${name}'`).join(", ")}] loop
    execute format('select exists (select 1 from %I)', name) into dirty;
    if dirty then
      execute format('delete from %I', name);
      for owned in
        select dependency.objid::regclass from pg_depend dependency
        join pg_class sequence on sequence.oid = dependency.objid and sequence.relkind = 'S'
        where dependency.refobjid = format('%I', name)::regclass and dependency.deptype in ('a', 'i')
      loop
        execute format('alter sequence %s restart', owned);
      end loop;
    end if;
  end loop;
  foreach name in array array[${JOB_STATE.map((name) => `'${name}'`).join(", ")}] loop
    if to_regclass(format('%I.%I', '${JOBS_SCHEMA}', name)) is not null then
      execute format('select exists (select 1 from %I.%I)', '${JOBS_SCHEMA}', name) into dirty;
      if dirty then
        execute format('delete from %I.%I', '${JOBS_SCHEMA}', name);
      end if;
    end if;
  end loop;
end
$reset$`;

export async function resetDb(): Promise<void> {
  await db.execute(sql.raw(RESET));
}

/**
 * A simulated outage, since the real database cannot go down per test. It makes
 * `pingDb()` fail and the auth double's `getSession` throw, reaching the 503 branch.
 */
let unreachable = false;

export function simulateDbOutage(down: boolean): void {
  unreachable = down;
}

/** Read by the auth double, so one switch drives both. */
export function isDbUnreachable(): boolean {
  return unreachable;
}

/** @public The client's export it stands in for (`mock.module`, `setup.ts`). */
export async function pingDb(): Promise<boolean> {
  if (unreachable) return false;
  try {
    await db.execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}

/** Names the hub's listening connection so a test can end its backend. */
const LISTENER_APPLICATION_NAME = "api-tests-listen";

/**
 * Ends every listener's backend on this database, as a dropped connection
 * would, and returns how many listened. Keep `current_database()`: the server
 * is shared, and the other workers' and worktrees' streams would answer 503.
 */
export async function terminateListeners(): Promise<number> {
  const [row] = rawRows<{ listening: number }>(
    await db.execute(
      sql`select (count(*) filter (where query ilike 'listen%'))::int as listening, count(pg_terminate_backend(pid)) as ended from pg_stat_activity where datname = current_database() and application_name = ${LISTENER_APPLICATION_NAME}`,
    ),
  );
  return row?.listening ?? 0;
}

/** Ends the backends named `applicationName` on this database, as a network fault would. */
export async function terminateSessionsOf(applicationName: string): Promise<number> {
  const [row] = rawRows<{ ended: number }>(
    await db.execute(
      sql`select count(pg_terminate_backend(pid))::int as ended from pg_stat_activity where datname = current_database() and application_name = ${applicationName}`,
    ),
  );
  return row?.ended ?? 0;
}

/** Drops every notification, as a connection whose re-listen failed in silence would. */
let deaf = false;
export function deafenListeners(on: boolean): void {
  deaf = on;
}

/** Delays each listen, as a slow database would, past the hub's next ping. */
let slowBy = 0;
export function slowListeners(ms: number): void {
  slowBy = ms;
}
/** How many upcoming listens fail, as a database refusing connections would. */
let refusing = 0;
export function refuseListeners(times: number): void {
  refusing = times;
}
async function beforeListening(): Promise<void> {
  if (slowBy > 0) await new Promise((resolve) => setTimeout(resolve, slowBy));
  if (refusing > 0) {
    refusing -= 1;
    throw new Error("the listening connection was refused");
  }
}

let standing = 0;
export function standingListeners(): number {
  return standing;
}

const listening = new Set<ReturnType<typeof postgres>>();

/**
 * How many listeners postgres.js holds for `channel`, read from its private
 * `listen.channels`, since Postgres does not expose another session's listeners.
 * Its test first sees an open stream here, so a driver that moves the field fails loudly instead of reading 0.
 */
export function heldListeners(channel: string): number {
  let held = 0;
  for (const client of listening) {
    const channels = (
      client.listen as unknown as { channels?: Record<string, { listeners: unknown[] }> }
    ).channels;
    held += channels?.[channel]?.listeners.length ?? 0;
  }
  return held;
}

export function openListener(): Listener {
  const client = postgres(POSTGRES_URL, {
    max: 1,
    prepare: false,
    ssl: false,
    connection: { application_name: LISTENER_APPLICATION_NAME },
  });
  listening.add(client);
  standing += 1;
  return {
    listen: async (channel, onNotify, onListen) => {
      await beforeListening();
      const { unlisten } = await client.listen(
        channel,
        (payload) => {
          if (!deaf) onNotify(payload);
        },
        onListen,
      );
      return { unlisten: async () => void (await unlisten()) };
    },
    end: async () => {
      if (listening.delete(client)) standing -= 1;
      await client.end({ timeout: 1 });
    },
  };
}

export async function closeDb(): Promise<void> {
  await postgresClient.end();
}
