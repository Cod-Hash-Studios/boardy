import type { JobRun } from "./index";

/**
 * Each job's work, kept apart from its handle. A caller holding a handle could otherwise run the
 * work on a hand-built payload, which would be granted whatever organization it named.
 * The import registry keeps this file inside this folder.
 */
export interface WorkerJob {
  /** Parses the payload as stored, then runs the work. */
  readonly run: (data: unknown, attempt: JobRun) => Promise<void>;
  /** Parses the payload as stored, then gives the work up. Absent when nothing is to settle. */
  readonly giveUp: ((data: unknown, output: unknown) => Promise<void>) | undefined;
}

const WORK = new WeakMap<object, WorkerJob>();

export function registerWork(handle: object, work: WorkerJob): void {
  if (WORK.has(handle)) throw new Error("A job's work is registered once");
  WORK.set(handle, work);
}

export function workOf(handle: object): WorkerJob {
  const work = WORK.get(handle);
  if (!work) throw new Error("No work is registered for this job: declare it with onDemandJob()");
  return work;
}
