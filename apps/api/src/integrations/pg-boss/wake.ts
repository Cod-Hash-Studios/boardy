import { SECOND } from "@app/utils/time";
import type { JobInsert } from "pg-boss";
import type { JobRun } from "./index";
import { registerWork } from "./registry";

/**
 * A wake job's queue holds no work, only the news that an outbox of ours has rows to drain. Its
 * queue is `stately`: one job queued and one running per key, so at most `slots` runs go at once.
 * A deferred wake gets a key of its own second, so it never takes the place of a wake for now.
 *
 * Wake after the commit, never inside it. A wake inside the transaction meets the job already
 * queued, which may run and find nothing before the commit, leaving the row with no run to come.
 * A crash between commit and wake is caught by the sweep (`startJobs()`).
 *
 * A run is never retried, since the sweep stands behind it. A run that leases rows wakes its job
 * deferred to the lease's end, so leased work waits one lease at most, never the sweep.
 *
 * `updateQueue` cannot change a queue's policy, so turning an existing queue into a wake job's
 * needs a new name.
 */
export interface WakeJobDeclaration<N extends string = string> {
  /** A product's are named by `WAKE_JOBS` (`@app/types`), held by `wakeJobs()`'s type. */
  name: N;
  /** Runs at once, across every replica. */
  slots: number;
  timeoutSeconds: number;
  /** A run that leaves work behind wakes its job again. */
  run: (run: JobRun) => Promise<void>;
}

/** Its run lives in `./registry.ts`, not on the handle. */
export interface WakeJob<N extends string = string> {
  readonly name: N;
  readonly slots: number;
  readonly timeoutSeconds: number;
}

export function wakeJob<const N extends string>(declaration: WakeJobDeclaration<N>): WakeJob<N> {
  const { run, ...declared } = declaration;
  const handle: WakeJob<N> = { ...declared };
  registerWork(handle, { run: (_data, attempt) => run(attempt), giveUp: undefined });
  return handle;
}

/** A deferred wake's key is `@` and the second it wakes at. */
const DEFERRED = "@";

export function isDeferredWake(key: string | null | undefined): boolean {
  return key?.startsWith(DEFERRED) === true;
}

/**
 * One job per slot, or one deferred to `at`. The second is rounded up, since a wake that ran before
 * its row came due would leave it to the sweep. Both sides read the database's clock, so they agree.
 */
export function wakesOf(job: WakeJob, at?: Date): JobInsert[] {
  const policy = { retryLimit: 0, expireInSeconds: job.timeoutSeconds };
  if (at) {
    const second = Math.ceil(at.getTime() / SECOND);
    return [
      { singletonKey: `${DEFERRED}${second}`, startAfter: new Date(second * SECOND), ...policy },
    ];
  }
  return Array.from({ length: job.slots }, (_, slot) => ({
    singletonKey: String(slot),
    ...policy,
  }));
}

/** One key twice in a batch is one job, so duplicates are dropped. */
export function onceEach(jobs: readonly JobInsert[]): JobInsert[] {
  const keys = new Set<string>();
  return jobs.filter(({ singletonKey }) => {
    if (singletonKey === undefined || keys.has(singletonKey)) return false;
    keys.add(singletonKey);
    return true;
  });
}
