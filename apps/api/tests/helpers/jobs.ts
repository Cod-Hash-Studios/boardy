import { afterAll, beforeAll } from "bun:test";
import { ON_DEMAND_JOBS } from "@app/types";
import { startJobSender, stopJobSender } from "../../src/db/jobs";
import type { JobRun, QueuedJob } from "../../src/integrations/pg-boss";
import { migrateJobs } from "../../src/integrations/pg-boss";
import { workOf } from "../../src/integrations/pg-boss/registry";
import { jobsConnection } from "./db";

/** The file's writes enqueue in their transactions, on these queues, which no worker empties. */
export function sendsJobs(names: readonly string[] = ON_DEMAND_JOBS): void {
  beforeAll(async () => {
    await migrateJobs(jobsConnection(), names);
    await startJobSender();
  });
  afterAll(stopJobSender);
}

/**
 * Runs one attempt as the worker does, through its registry, with the payload
 * parsed and an organization job granted. The product has no such door.
 */
export function runJobForTest(job: QueuedJob, payload: unknown, attempt: JobRun): Promise<void> {
  return workOf(job).run(payload, attempt);
}

/** Calls the give-up as the dead-letter worker does, with the last attempt's payload. */
export async function giveUpForTest(
  job: QueuedJob,
  payload: unknown,
  output: unknown,
): Promise<void> {
  await workOf(job).giveUp?.(payload, output);
}
