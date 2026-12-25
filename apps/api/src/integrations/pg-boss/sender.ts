import type { OnDemandJobName } from "@app/types";
import { sql } from "drizzle-orm";
import { fromDrizzle, PgBoss } from "pg-boss";
import type { z } from "zod";
import { JOBS_SCHEMA, keyedJobId, type OnDemandJob, retryOptionsOf } from "./index";
import { onceEach, type WakeJob, wakesOf } from "./wake";

/**
 * Only `db/jobs.ts` builds a sender, so an organization job is always written with its enqueuer's
 * grant. A sender built elsewhere could name any organization, which the runner would then grant.
 * The import registry enforces it.
 */

export interface EnqueueOptions {
  /** Fetched before a lower one, then by age: pg-boss's own order. 0 when absent. */
  priority?: number;
  /** One priority a payload, in their order, for a burst written in one insert; wins over `priority`. */
  priorities?: readonly number[];
  /** Run this many seconds from now at the soonest. */
  afterSeconds?: number;
}

export interface JobSender {
  /** Start it once at boot, outside any transaction, or on a single connection it deadlocks. */
  start: () => Promise<void>;
  enqueue: <S extends z.ZodObject>(
    job: OnDemandJob<S>,
    payloads: readonly z.infer<S>[],
    tx: Parameters<typeof fromDrizzle>[0],
    options?: EnqueueOptions,
  ) => Promise<void>;
  /** Whether one of these jobs runs or is due, for the work that lets them pass. */
  anyDue: (jobs: readonly OnDemandJobName[]) => Promise<boolean>;
  /** Call it after the commit of what the job must find, never inside (`./wake.ts`). `undefined` wakes at once. */
  wake: (job: WakeJob, at: readonly (Date | undefined)[]) => Promise<void>;
  stop: () => Promise<void>;
}

/** Each job is written through the transaction `enqueue` is handed, so it exists only if that commits. */
export function createJobSender(
  database: Parameters<typeof fromDrizzle>[0],
  onError: (error: unknown) => void,
): JobSender {
  const boss = new PgBoss({
    db: fromDrizzle(database, sql),
    schema: JOBS_SCHEMA,
    migrate: false,
    schedule: false,
    supervise: false,
    // A sender works no job. Registering would also bind a Date that postgres.js refuses through
    // the Drizzle adapter (ERR_INVALID_ARG_TYPE) at every start.
    registerInstance: false,
  });
  boss.on("error", onError);
  let started: Promise<unknown> | null = null;
  const start = async () => {
    started ??= boss.start().catch((error: unknown) => {
      started = null;
      throw error;
    });
    await started;
  };
  return {
    start,
    async enqueue(job, payloads, tx, options = {}) {
      if (payloads.length === 0) return;
      if (started === null)
        throw new Error("The job sender is not started: start it at the process's boot");
      await started;
      // pg-boss refuses one key twice in a batch.
      const ids = new Set<string>();
      const once = payloads
        .map((payload, index) => ({
          payload,
          priority: options.priorities?.[index] ?? options.priority,
        }))
        .filter(({ payload }) => {
          if (!job.key) return true;
          const id = keyedJobId(job.name, job.key(payload));
          if (ids.has(id)) return false;
          ids.add(id);
          return true;
        });
      await boss.insert(
        job.name,
        once.map(({ payload, priority }) => ({
          ...(job.key ? { id: keyedJobId(job.name, job.key(payload)) } : {}),
          data: job.payload.parse(payload),
          ...retryOptionsOf(job.failure),
          ...(priority ? { priority } : {}),
          ...(options.afterSeconds ? { startAfter: options.afterSeconds } : {}),
        })),
        { db: fromDrizzle(tx, sql) },
      );
    },
    async anyDue(jobs) {
      const { rows } = await fromDrizzle(database, sql).executeSql(
        `select exists (
           select 1 from ${JOBS_SCHEMA}.job
           where name = any($1::text[])
             and (state = 'active' or (state in ('created', 'retry') and start_after <= now()))
         ) as due`,
        [[...jobs]],
      );
      return (rows as { due: boolean }[])[0]?.due ?? false;
    },
    async wake(job, at) {
      if (started === null)
        throw new Error("The job sender is not started: start it at the process's boot");
      await started;
      await boss.insert(job.name, onceEach(at.flatMap((instant) => wakesOf(job, instant))));
    },
    async stop() {
      if (started === null) return;
      await started.catch(() => undefined);
      await boss.stop({ graceful: false, close: false });
      started = null;
    },
  };
}
