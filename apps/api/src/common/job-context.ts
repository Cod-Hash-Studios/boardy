import { AsyncLocalStorage } from "node:async_hooks";

/*
 * The job a piece of work runs for, opened by the worker around each attempt.
 * Job-only code checks `runningJob()`, so a request reaching it fails in
 * every process, tests included.
 *
 * It also carries the attempt's timeout signal, which vendor calls read
 * without each module passing it down, and the worker's stop, which a long
 * run checks between steps.
 */

/** pg-boss's run id, which its retries keep, and the attempt number. */
export interface AttemptOf {
  jobId: string;
  /** 1 for the first attempt, 2 for the first retry. */
  attempt: number;
}

const current = new AsyncLocalStorage<{
  job: string;
  signal: AbortSignal | null;
  run: AttemptOf | null;
  stopping: AbortSignal | null;
}>();

/** Runs `work` as `job`. `signal` aborts at the attempt's timeout, `stopping` when the worker stops. */
export function runAsJob<T>(
  job: string,
  work: () => Promise<T>,
  signal: AbortSignal | null = null,
  run: AttemptOf | null = null,
  stopping: AbortSignal | null = null,
): Promise<T> {
  return current.run({ job, signal, run, stopping }, work);
}

/**
 * Whether the attempt should end at its next step. A many-step run checks it
 * between steps, so a stop never falls between an effect and its record.
 */
export function attemptStopping(): boolean {
  const store = current.getStore();
  return store?.stopping?.aborted === true || store?.signal?.aborted === true;
}

export function runningAttempt(): (AttemptOf & { job: string }) | null {
  const store = current.getStore();
  return store?.run ? { job: store.job, ...store.run } : null;
}

export function runningJob(): string | null {
  return current.getStore()?.job ?? null;
}

/** The attempt's signal combined with the call's `own`, whichever aborts first. */
export function attemptSignal(own?: AbortSignal | null): AbortSignal | undefined {
  const attempt = current.getStore()?.signal ?? null;
  if (attempt && own) return AbortSignal.any([attempt, own]);
  return attempt ?? own ?? undefined;
}
