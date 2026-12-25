import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { until } from "@app/testing/wait";
import {
  type ExhaustedJob,
  type RunningJobs,
  type ScheduledJob,
  startJobs,
} from "../../../src/integrations/pg-boss";
import { jobsConnection, resetDb } from "../../helpers/db";

let running: RunningJobs | null = null;

// Otherwise another file's dead-lettered job could be the first one reported here.
beforeEach(resetDb);

afterEach(async () => {
  await running?.stop(1_000);
  running = null;
});

describe("a job's failure policy", () => {
  it("stops retrying at its bound, and reports the job once it spent them", async () => {
    const name = `always-fails-${crypto.randomUUID().slice(0, 8)}`;
    let attempts = 0;
    const exhausted: ExhaustedJob[] = [];
    const errors: (string | undefined)[] = [];
    const attempted: (number | undefined)[] = [];
    const runs = new Set<string>();
    const job: ScheduledJob = {
      name,
      // New Year's midnight, so the schedule never fires during the test.
      cron: "0 0 1 1 *",
      run: async () => {
        attempts += 1;
        throw new Error("the job always fails");
      },
      failure: { retries: 2, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 30 },
    };
    running = await startJobs(
      jobsConnection(),
      [job],
      {
        onError: (_error, context) => {
          errors.push(context.job);
          attempted.push(context.attempt);
          if (context.jobId) runs.add(context.jobId);
        },
        onSucceeded: () => undefined,
        onExhausted: (failure) => exhausted.push(failure),
      },
      { pollingIntervalSeconds: 0.5 },
    );

    const id = await running.runNow(name);
    expect(id).not.toBeNull();
    await until("the dead-lettered job", () => exhausted.length > 0, { timeoutMs: 15_000 });

    expect(attempts).toBe(3);
    expect(errors).toEqual([name, name, name]);
    // Each attempt is named, and all three belong to the one run.
    expect(attempted).toEqual([1, 2, 3]);
    expect([...runs]).toEqual([id as string]);
    expect(await running.stateOf(name, id as string)).toBe("failed");
    expect(exhausted[0]).toMatchObject({ job: name, jobId: id, attempts: 3 });
    expect(JSON.stringify(exhausted[0]?.output)).toContain("the job always fails");
  }, 20_000);
});
