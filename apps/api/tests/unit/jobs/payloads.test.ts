import { describe, expect, it } from "bun:test";
import {
  JOB_PAYLOAD_FIELDS,
  kindOf,
  ON_DEMAND_JOBS,
  rowId,
  SCHEDULED_JOBS,
  WAKE_JOBS,
} from "@app/types";
import { z } from "zod";
import { onDemandJobs, wakeJobs, workerJobs } from "../../../src/jobs/worker-jobs";

/**
 * A payload carries ids only, never a value read at run time or anything a person wrote,
 * which the queue's tables would keep. Every `ON_DEMAND_JOBS` and `WAKE_JOBS` name has its work.
 */

/** Beneath `.nullable()` and `.optional()`. */
function builtFrom(field: z.ZodType): z.ZodType {
  let inner = field;
  while (inner instanceof z.ZodNullable || inner instanceof z.ZodOptional)
    inner = inner.unwrap() as z.ZodType;
  return inner;
}

/** The fields of `payload` not built of ids. */
function refusedFields(name: string, payload: z.ZodObject): string[] {
  return Object.entries(payload.shape as Record<string, z.ZodType>)
    .filter(([, field]) => !JOB_PAYLOAD_FIELDS.has(builtFrom(field)))
    .map(([field]) => `${name}.${field}`);
}

describe("an on-demand job's payload", () => {
  it("passes when built of ids, nullable or optional at most", () => {
    const payload = z.object({
      organizationId: rowId(),
      memberId: rowId().nullable(),
      task: kindOf(["send", "purge"]).optional(),
    });
    expect(refusedFields("probe", payload)).toEqual([]);
  });

  it("refuses a field built otherwise, even one that looks like an id", () => {
    const payload = z.object({ id: z.uuid(), email: z.string(), id2: rowId() });
    expect(refusedFields("probe", payload)).toEqual(["probe.id", "probe.email"]);
  });

  it("is built of ids for every job the worker runs", () => {
    expect(onDemandJobs().flatMap(({ name, payload }) => refusedFields(name, payload))).toEqual([]);
  });
});

describe("the on-demand jobs", () => {
  it("are the names the migrator makes queues for, each with its work, once", () => {
    const worked = onDemandJobs().map(({ name }) => name);
    expect([...worked].sort()).toEqual([...ON_DEMAND_JOBS].sort());
    expect(new Set(worked).size).toBe(worked.length);
  });
});

describe("the wake jobs", () => {
  it("are the names the migrator makes stately queues for, each with its run, once", () => {
    const woken = wakeJobs().map(({ name }) => name);
    expect([...woken].sort()).toEqual([...WAKE_JOBS].sort());
    expect(new Set(woken).size).toBe(woken.length);
  });
});

describe("the scheduled jobs", () => {
  it("are the names of SCHEDULED_JOBS, each with its schedule, once", () => {
    expect(workerJobs().map(({ name }) => name)).toEqual([...SCHEDULED_JOBS]);
  });
});
