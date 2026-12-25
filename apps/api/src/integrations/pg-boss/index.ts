import { DAY, SECOND, secondsOf } from "@app/utils/time";
import { sql } from "drizzle-orm";
import { type JobWithMetadata, PgBoss } from "pg-boss";
import pgBossPackage from "pg-boss/package.json" with { type: "json" };
import type { z } from "zod";
import { hashedId } from "../../common/hashed-id";
import { type AttemptOf, runAsJob } from "../../common/job-context";
import { storableError } from "../../common/observability";
import type { ExecutesSql } from "../../db/migration-journal";
import { rawRows } from "../../db/returning";
import type { ResolvedSsl } from "../../db/ssl";
import { registerWork, workOf } from "./registry";
import { isDeferredWake, onceEach, type WakeJob, wakesOf } from "./wake";

/**
 * The only importer of pg-boss. Jobs live in this database, so they survive a restart, and each
 * claim is a `SKIP LOCKED` row, so two workers never run the same job.
 *
 * Only `db/migrate.ts` creates and migrates the schema. An instance that was not started refuses to
 * insert, so an enqueuing process holds a started one of its own (`./sender.ts`).
 */

/** Named rather than left to pg-boss's default, so the schema gate reads the one it uses. */
export const JOBS_SCHEMA = "pgboss";

/** With `migrate: false`, pg-boss refuses to start on any other schema version, older or newer. */
export const JOBS_SCHEMA_VERSION: number = pgBossPackage.pgboss.schema;

export interface JobsConnection {
  connectionString: string;
  ssl: ResolvedSsl;
  applicationName: string;
  max: number;
}

/** Required of every job. The type caps retries at five, and a job that spends them is dead-lettered. */
export interface FailurePolicy {
  /** Attempts after the first. Zero for work that must not run twice. */
  retries: 0 | 1 | 2 | 3 | 4 | 5;
  /** In seconds. Doubled at each attempt when `backoff` is set. */
  retryDelaySeconds: number;
  backoff: boolean;
  /** In seconds, from one second to a day. A longer attempt counts as failed. */
  timeoutSeconds: number;
}

/** The one translation to pg-boss's options, for a queue and an inserted job alike. */
export function retryOptionsOf(policy: FailurePolicy) {
  return {
    retryLimit: policy.retries,
    retryDelay: policy.retryDelaySeconds,
    retryBackoff: policy.backoff,
    expireInSeconds: policy.timeoutSeconds,
  };
}

/**
 * The least pg-boss waits before the next retry, in milliseconds. It copies pg-boss's formula
 * (`pg-boss/dist/plans.js`) for `throttleWaitMs()`, and `tests/integration/jobs/on-demand.test.ts`
 * holds the two together.
 */
export function retryDelayOf(policy: FailurePolicy, attempt: number): number {
  if (!policy.backoff) return policy.retryDelaySeconds * SECOND;
  return Math.max(policy.retryDelaySeconds, 1) * SECOND * 2 ** (Math.min(16, attempt) - 1);
}

export interface JobRun extends AttemptOf {
  /** The one it was enqueued with (`EnqueueOptions`), for a job that hands its work on. */
  priority?: number;
}

/** A product's scheduled jobs are named by `SCHEDULED_JOBS` (`@app/types`). */
export interface ScheduledJob<N extends string = string> {
  /** One queue per job, so one kind of work never waits behind another. */
  name: N;
  /** A cron expression, read in UTC. */
  cron: string;
  /** Must be idempotent: a job runs at least once, and a retry runs it again. */
  run: (run: JobRun) => Promise<void>;
  failure: FailurePolicy;
}

/**
 * A job enqueued in the transaction that asks for it (`enqueue()`, `db/jobs.ts`). Its payload holds
 * ids only, so its work reads the rows as they are when it runs. The work must be idempotent.
 */
export interface OnDemandJobDeclaration<
  S extends z.ZodObject = z.ZodObject,
  N extends string = string,
> {
  /** A product's are named by `ON_DEMAND_JOBS` (`@app/types`), held by `onDemandJobs()`'s type. */
  name: N;
  payload: S;
  /** A job enqueued under the key of one still kept is not enqueued twice. Unset, every enqueue is new. */
  key?: (payload: z.infer<S>) => string;
  failure: FailurePolicy;
  /**
   * The runs one worker takes at once, 1 by default. Raise it for work that waits on something
   * outside the database, such as a page a headless browser draws.
   */
  concurrency?: number;
  run: (payload: z.infer<S>, run: JobRun) => Promise<void>;
  /**
   * Settles the work once every attempt failed, for example by marking a request failed. The
   * dead-letter worker runs it whatever ended the last attempt, even a killed process.
   *
   * It must be idempotent, since `DEAD_LETTER_POLICY` retries it. `aiJob()` requires it.
   */
  onGiveUp?: (payload: z.infer<S>, output: unknown) => Promise<void>;
}

export interface QueuedJob<N extends string = string> {
  readonly name: N;
  readonly payload: z.ZodObject;
  /** The runs one worker takes at once; 1 unless its declaration raises it. */
  readonly concurrency?: number;
}

/** The work is not on the handle but in `./registry.ts`, so no holder of the handle can run it. */
export interface OnDemandJob<S extends z.ZodObject = z.ZodObject, N extends string = string>
  extends QueuedJob<N> {
  readonly payload: S;
  readonly key: ((payload: z.infer<S>) => string) | undefined;
  readonly failure: FailurePolicy;
  readonly concurrency: number;
}

/** The same work gets the same id, which pg-boss inserts once (`ON CONFLICT DO NOTHING`) while kept. */
export function keyedJobId(name: string, key: string): string {
  return hashedId(`${name}\u0000${key}`);
}

/** Registers the work for the worker alone (`./registry.ts`) and returns the handle. */
export function onDemandJob<S extends z.ZodObject, const N extends string>(
  job: OnDemandJobDeclaration<S, N>,
): OnDemandJob<S, N> {
  const { name, payload, key, failure, run, onGiveUp, concurrency = 1 } = job;
  const handle: OnDemandJob<S, N> = { name, payload, key, failure, concurrency };
  registerWork(handle, {
    run: (data, attempt) => run(payload.parse(data), attempt),
    giveUp: onGiveUp && ((data, output) => onGiveUp(payload.parse(data), output)),
  });
  return handle;
}

export interface ExhaustedJob {
  job: string;
  /** `null` if pg-boss kept none. */
  jobId: string | null;
  attempts: number;
  output: unknown;
}

/** `startJobs()` adds this schedule to wake every wake job (`./wake.ts`). */
export const WAKE_SWEEP = "wake-sweep";

export const DEAD_LETTER_QUEUE = "dead-letter";

/** Retries a give-up that threw. pg-boss applies this queue's policy, not the source job's. */
export const DEAD_LETTER_POLICY = { retryLimit: 3, retryDelay: 60, retryBackoff: true };

/**
 * - The migrator, as the schema's owner, installs and migrates the schema and makes the queues.
 * - The worker, as the application's role, works and schedules: rows alone, which its grants allow.
 * - The supervisor, as the owner, runs pg-boss's maintenance: expiry, retention, queue counts and
 *   the rebuild of a bloated index, which is DDL and needs the owner (`superviseJobs()`). It is
 *   `migrate` too, since pg-boss runs a migration's background index builds (its `bam` table) on a
 *   migrating instance alone, and the migrator stops at once; it starts past the schema gate, so
 *   the schema is current and it migrates nothing.
 */
type BossRole = "migrator" | "worker" | "supervisor";

function bossFor(
  connection: JobsConnection,
  role: BossRole,
  superviseIntervalSeconds?: number,
): PgBoss {
  const where = {
    connectionString: connection.connectionString,
    ssl: connection.ssl === false ? undefined : connection.ssl,
    application_name: connection.applicationName,
    max: connection.max,
  };
  return new PgBoss({
    ...where,
    schema: JOBS_SCHEMA,
    migrate: role !== "worker",
    schedule: role === "worker",
    supervise: role === "supervisor",
    // A job just written wakes a worker of its queue (`notify`), on a connection of its own; the
    // polling goes on, for a notification lost.
    useListenNotify: role === "worker",
    ...(superviseIntervalSeconds ? { superviseIntervalSeconds } : {}),
  });
}

/**
 * The supervisor's half, in a process of its own that alone holds the owner's URL
 * (`jobs/supervise.ts`), so no job runs with the power to change the schema.
 */
export async function superviseJobs(
  connection: JobsConnection,
  onError: (error: unknown) => void,
  options: { intervalSeconds?: number } = {},
): Promise<{ stop: () => Promise<void> }> {
  const boss = bossFor(connection, "supervisor", options.intervalSeconds);
  boss.on("error", onError);
  await boss.start();
  return { stop: () => boss.stop({ graceful: true, close: true }) };
}

/** Short, since a wake run records nothing a heartbeat reads. */
const WAKE_KEPT_SECONDS = secondsOf(DAY);

/**
 * The migrator's half. Queues are made here, not by the worker, because pg-boss refuses a job for a
 * missing queue and a request may enqueue before any worker started.
 */
export async function migrateJobs(
  connection: JobsConnection,
  onDemand: readonly string[] = [],
  wakes: readonly string[] = [],
): Promise<void> {
  const boss = bossFor(connection, "migrator");
  await boss.start();
  try {
    if (onDemand.length > 0) {
      await boss.createQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_POLICY);
      await boss.updateQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_POLICY);
    }
    for (const name of onDemand) {
      const queue = { deadLetter: DEAD_LETTER_QUEUE, notify: true };
      await boss.createQueue(name, queue);
      // A queue an earlier release made keeps its options otherwise.
      await boss.updateQueue(name, queue);
    }
    // No dead letter: a failed wake run is reported as an attempt, and the next wake runs again.
    for (const name of wakes)
      await boss.createQueue(name, {
        policy: "stately",
        retryLimit: 0,
        deleteAfterSeconds: WAKE_KEPT_SECONDS,
      });
  } finally {
    await boss.stop({ graceful: false, close: true });
  }
}

/** `null` before the migrator installed it. Runs the same statements as pg-boss's own check. */
export async function jobsSchemaVersion(db: ExecutesSql): Promise<number | null> {
  const [table] = rawRows<{ name: unknown }>(
    await db.execute(sql`select to_regclass(${`${JOBS_SCHEMA}.version`}) as name`),
  );
  if (!table?.name) return null;
  const [row] = rawRows<{ version: unknown }>(
    await db.execute(sql.raw(`select version from ${JOBS_SCHEMA}.version`)),
  );
  return row ? Number(row.version) : null;
}

/** Read from pg-boss's own history, which `startJobs` keeps for three periods. */
export interface JobHeartbeat {
  name: string;
  /** The longest gap between two of the schedule's next occurrences. */
  periodMs: number;
  lastSucceededAt: Date | null;
  /** The reference for a job that never succeeded yet. */
  queueCreatedAt: Date;
}

/** Enough to cover a week of a weekday cron. */
const PERIOD_SAMPLE = 8;

function periodOf(boss: PgBoss, cron: string, from: Date): number {
  const next = boss.previewSchedule(cron, { tz: "UTC", from, count: PERIOD_SAMPLE });
  let longest = 0;
  for (let i = 1; i < next.length; i++) {
    longest = Math.max(longest, (next[i]?.getTime() ?? 0) - (next[i - 1]?.getTime() ?? 0));
  }
  return longest;
}

/** pg-boss's default retention, kept as the floor for a short period. */
const DEFAULT_RETENTION_SECONDS = secondsOf(7 * DAY);

export interface RunningJobs {
  schedules: () => Promise<{ name: string; cron: string; timezone: string }[]>;
  /** For the tests. */
  stateOf: (name: string, id: string) => Promise<JobWithMetadata["state"] | null>;
  runNow: (name: string) => Promise<string | null>;
  heartbeats: () => Promise<JobHeartbeat[]>;
  /** Jobs due and not yet taken, and the oldest one's wait by the database's clock. */
  queue: () => Promise<{ depth: number; oldestAgeSeconds: number | null }>;
  stop: (timeoutMs: number) => Promise<void>;
}

/** pg-boss's own faults go to `onError`, since an instance without an `error` listener ends the process. */
export async function startJobs(
  connection: JobsConnection,
  jobs: ScheduledJob[],
  handlers: {
    onError: (error: unknown, context: { job?: string } & Partial<JobRun>) => void;
    onSucceeded: (context: { job: string; durationMs: number; waitedMs?: number } & JobRun) => void;
    onExhausted: (failure: ExhaustedJob) => void;
  },
  options: {
    pollingIntervalSeconds?: number;
    onDemand?: readonly QueuedJob[];
    wakes?: readonly WakeJob[];
  } = {},
): Promise<RunningJobs> {
  const pollingIntervalSeconds = options.pollingIntervalSeconds ?? 2;
  const polling = { pollingIntervalSeconds, notifyPollingIntervalSeconds: pollingIntervalSeconds };
  const onDemand = options.onDemand ?? [];
  const wakes = options.wakes ?? [];
  const boss = bossFor(connection, "worker");
  // Aborted when the stop begins, so a long run ends at its next step (`attemptStopping()`).
  const stopping = new AbortController();
  const wakeAll = () =>
    Promise.all(wakes.map((wake) => boss.insert(wake.name, onceEach(wakesOf(wake)))));
  // Catches a wake lost to a crash, rows no write woke, and a failed run (`./wake.ts`).
  const scheduled: ScheduledJob[] =
    wakes.length === 0
      ? jobs
      : [
          ...jobs,
          {
            name: WAKE_SWEEP,
            cron: "*/15 * * * *",
            run: async () => {
              await wakeAll();
            },
            failure: { retries: 0, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 60 },
          },
        ];

  /** pg-boss stores what is thrown, so a failure is stored without a statement's parameters. */
  const attempt = async (
    job: string,
    claimed: { id: string; retryCount: number; signal: AbortSignal },
    work: (run: JobRun) => Promise<void>,
    /** How long it was due before a worker took it. */
    waited: { waitedMs?: number } = {},
  ) => {
    const run: JobRun = { jobId: claimed.id, attempt: claimed.retryCount + 1 };
    const start = performance.now();
    try {
      await runAsJob(job, () => work(run), claimed.signal, run, stopping.signal);
    } catch (error) {
      handlers.onError(error, { job, ...run });
      throw storableError(error);
    }
    const durationMs = Math.round(performance.now() - start);
    handlers.onSucceeded({ job, ...run, durationMs, ...waited });
  };
  boss.on("error", (error) => handlers.onError(error, {}));
  await boss.start();

  // `createQueue` leaves an existing queue as it is, so `updateQueue` applies the current policy.
  await boss.createQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_POLICY);
  await boss.updateQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_POLICY);
  const givingUp = new Map(onDemand.map((job) => [job.name, job]));
  await boss.work(DEAD_LETTER_QUEUE, { ...polling, includeMetadata: true }, async (batch) => {
    for (const dead of batch) {
      const name = dead.sourceName ?? "unknown";
      // Reported once, on the dead-letter job's first attempt.
      if (dead.retryCount === 0)
        handlers.onExhausted({
          job: name,
          jobId: dead.sourceId ?? null,
          attempts: (dead.sourceRetryCount ?? 0) + 1,
          output: dead.sourceOutput,
        });
      const job = givingUp.get(name);
      const giveUp = job && workOf(job).giveUp;
      if (!giveUp) continue;
      try {
        await giveUp(dead.data, dead.sourceOutput);
      } catch (error) {
        handlers.onError(error, { job: name, jobId: dead.sourceId ?? undefined });
        throw storableError(error);
      }
    }
  });

  // The database keeps schedules across releases. An undeclared one would enqueue runs nothing works on.
  const declared = new Set(scheduled.map(({ name }) => name));
  for (const { name, key } of await boss.getSchedules())
    if (!declared.has(name)) await boss.unschedule(name, key);

  const periods = new Map(scheduled.map((job) => [job.name, periodOf(boss, job.cron, new Date())]));
  for (const job of scheduled) {
    const policy = {
      ...retryOptionsOf(job.failure),
      deadLetter: DEAD_LETTER_QUEUE,
      // Outlasts the heartbeat's two-period look-back, or a weekly job would read as overdue.
      deleteAfterSeconds: Math.max(
        DEFAULT_RETENTION_SECONDS,
        secondsOf(3 * (periods.get(job.name) ?? 0)),
      ),
    };
    await boss.createQueue(job.name, { ...policy, policy: "singleton" });
    await boss.updateQueue(job.name, policy);
    await boss.schedule(job.name, job.cron, null, { tz: "UTC" });
    await boss.work(job.name, polling, async (batch) => {
      for (const claimed of batch) await attempt(job.name, claimed, (run) => job.run(run));
    });
  }
  for (const job of onDemand) {
    const work = workOf(job);
    // One worker a run, each known by its id: a job ended, it looks for the next at once. Left to
    // itself, it waits out the rest of its polling interval, so a burst of short jobs is worked at one
    // an interval.
    for (let run = 0; run < (job.concurrency ?? 1); run++) {
      const worker = boss.work(job.name, { ...polling, includeMetadata: true }, async (batch) => {
        try {
          for (const claimed of batch) {
            const waitedMs = claimed.startedOn.getTime() - claimed.startAfter.getTime();
            const { data, priority } = claimed;
            const run = (run: JobRun) => work.run(data, { ...run, priority });
            await attempt(job.name, claimed, run, { waitedMs });
          }
        } finally {
          boss.notifyWorker(await worker);
        }
      });
      await worker;
    }
  }

  for (const wake of wakes) {
    const work = workOf(wake);
    // One run per slot and one more, so a deferred wake never waits behind a slice.
    await boss.work(
      wake.name,
      { ...polling, localConcurrency: wake.slots + 1, includeMetadata: true },
      async (batch) => {
        for (const claimed of batch) {
          // A deferred wake wakes every slot and runs no drain of its own.
          if (isDeferredWake(claimed.singletonKey))
            await attempt(wake.name, claimed, async () => {
              await boss.insert(wake.name, onceEach(wakesOf(wake)));
            });
          else await attempt(wake.name, claimed, (run) => work.run(claimed.data, run));
        }
      },
    );
  }
  // At boot, for rows a previous release or a stop's last slice left.
  await wakeAll();

  return {
    schedules: async () =>
      (await boss.getSchedules()).map(({ name, cron, timezone }) => ({ name, cron, timezone })),
    stateOf: async (name, id) => (await boss.findJobs(name, { id }))[0]?.state ?? null,
    runNow: (name) => boss.send(name, null),
    heartbeats: async () => {
      if (scheduled.length === 0) return [];
      const { rows } = await boss.getDb().executeSql(
        `select q.name, q.created_on as "createdOn",
           (select max(j.completed_on) from ${JOBS_SCHEMA}.job j
             where j.name = q.name and j.state = 'completed') as "lastCompletedOn"
         from ${JOBS_SCHEMA}.queue q where q.name = any($1::text[])`,
        [scheduled.map(({ name }) => name)],
      );
      const byName = new Map(
        // node-postgres answers a `timestamptz` as a `Date`.
        (rows as { name: string; createdOn: Date; lastCompletedOn: Date | null }[]).map((row) => [
          row.name,
          row,
        ]),
      );
      return scheduled.map(({ name }) => {
        const row = byName.get(name);
        return {
          name,
          periodMs: periods.get(name) ?? 0,
          lastSucceededAt: row?.lastCompletedOn ?? null,
          queueCreatedAt: row?.createdOn ?? new Date(),
        };
      });
    },
    queue: async () => {
      const { rows } = await boss.getDb().executeSql(
        `select count(*)::int as depth,
           floor(extract(epoch from now() - min(start_after)))::int as "oldestAgeSeconds"
         from ${JOBS_SCHEMA}.job
         where state in ('created', 'retry') and start_after <= now()`,
        [],
      );
      const [row] = rows as { depth: number; oldestAgeSeconds: number | null }[];
      return { depth: row?.depth ?? 0, oldestAgeSeconds: row?.oldestAgeSeconds ?? null };
    },
    stop: (timeoutMs) => {
      stopping.abort();
      return boss.stop({ graceful: true, close: true, timeout: timeoutMs });
    },
  };
}
