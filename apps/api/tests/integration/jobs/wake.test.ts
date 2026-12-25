import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { until } from "@app/testing/wait";
import { SECOND } from "@app/utils/time";
import { sql } from "drizzle-orm";
import { attemptStopping } from "../../../src/common/job-context";
import { startJobSender, stopJobSender, wake } from "../../../src/db/jobs";
import { journalEntries } from "../../../src/db/migration-journal";
import { rawRows } from "../../../src/db/returning";
import { withTransaction } from "../../../src/db/tenant";
import {
  DEAD_LETTER_QUEUE,
  JOBS_SCHEMA,
  migrateJobs,
  WAKE_SWEEP,
} from "../../../src/integrations/pg-boss";
import { type WakeJob, wakeJob } from "../../../src/integrations/pg-boss/wake";
import { startWorker, type Worker } from "../../../src/jobs/start-worker";
import { db, jobsConnection, resetDb } from "../../helpers/db";

const ran: string[] = [];
const probe = wakeJob({
  name: "probe.wake",
  slots: 2,
  timeoutSeconds: 30,
  run: async ({ jobId }) => {
    ran.push(jobId);
  },
});

let sawStop = false;
const lasting = wakeJob({
  name: "probe.wake-lasting",
  slots: 1,
  timeoutSeconds: 30,
  run: async () => {
    await until("the worker's stop", () => attemptStopping(), { timeoutMs: 8_000 });
    sawStop = true;
  },
});

const failing = wakeJob({
  name: "probe.wake-failing",
  slots: 1,
  timeoutSeconds: 30,
  run: async () => {
    throw new Error("probe failure");
  },
});

const WAKES = [probe.name, lasting.name, failing.name];

const jobsOf = async (name: string) =>
  rawRows<{ key: string; state: string; startAfter: number }>(
    await db.execute(
      sql`select singleton_key as key, state, (extract(epoch from start_after) * 1000)::float8 as "startAfter" from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${name} order by singleton_key`,
    ),
  );

let worker: Worker | null = null;

const started = async (wakes: readonly WakeJob[] = [probe]) => {
  worker = startWorker({
    connection: jobsConnection(),
    db,
    entries: await journalEntries(new URL("../../../drizzle", import.meta.url).pathname),
    jobs: [],
    wakes,
    port: 0,
    allowForeignHistory: false,
    pollingIntervalSeconds: 0.5,
  });
  await worker.started;
  return worker;
};

beforeAll(async () => {
  await migrateJobs(jobsConnection(), [], WAKES);
  await startJobSender();
});
afterAll(stopJobSender);

beforeEach(async () => {
  await resetDb();
  ran.length = 0;
  sawStop = false;
});

afterEach(async () => {
  await worker?.stop(1_000);
  worker = null;
});

describe("a wake", () => {
  it("is one job a slot, however often it is asked for while queued", async () => {
    await wake(probe);
    await wake(probe);
    expect(await jobsOf(probe.name)).toEqual([
      expect.objectContaining({ key: "0", state: "created" }),
      expect.objectContaining({ key: "1", state: "created" }),
    ]);
  });

  it("deferred, goes under its own second, rounded up, and never takes a slot's place", async () => {
    // 300 ms into a second, so rounding down would run it early.
    const at = new Date((Math.floor(Date.now() / SECOND) + 60) * SECOND + 300);
    await wake(probe, at);
    await wake(probe, new Date(at.getTime() + 200));
    await wake(probe);
    const second = Math.ceil(at.getTime() / SECOND);
    const jobs = await jobsOf(probe.name);
    expect(jobs.map(({ key }) => key)).toEqual(["0", "1", `@${second}`]);
    const deferred = jobs.find(({ key }) => key.startsWith("@"));
    expect(deferred?.startAfter).toBe(second * SECOND);
    expect(deferred?.startAfter).toBeGreaterThanOrEqual(at.getTime());
  });

  it("asked for in a transaction, is sent once it commits, and never after a rollback", async () => {
    await withTransaction(async () => {
      await wake(probe);
      // Nothing is sent while the transaction is open.
      expect(await jobsOf(probe.name)).toEqual([]);
    });
    expect(await jobsOf(probe.name)).toHaveLength(2);

    await resetDb();
    await withTransaction(async () => {
      await wake(probe);
      throw new Error("refused");
    }).catch(() => undefined);
    expect(await jobsOf(probe.name)).toEqual([]);
  });
});

describe("the worker", () => {
  it("wakes every wake job at its boot, and schedules the sweep that wakes them after", async () => {
    const running = await started();
    await until("a run of each slot", () => ran.length >= probe.slots);
    expect(await running.jobs()?.schedules()).toContainEqual({
      name: WAKE_SWEEP,
      cron: "*/15 * * * *",
      timezone: "UTC",
    });
  });

  it("runs a deferred wake as a wake of every slot, and no run of its own", async () => {
    await started();
    await until("the boot's runs", () => ran.length >= probe.slots);
    await until("the boot's runs to end", async () =>
      (await jobsOf(probe.name)).every(({ state }) => state === "completed"),
    );
    const before = ran.length;
    await wake(probe, new Date(Date.now() + SECOND));
    await until("a run of each slot", () => ran.length >= before + probe.slots);
    const deferred = (await jobsOf(probe.name)).filter(({ key }) => key.startsWith("@"));
    expect(deferred.map(({ state }) => state)).toEqual(["completed"]);
  });

  it("tells a run it stops, so the run ends within the stop's grace rather than being failed", async () => {
    const running = await started([lasting]);
    await until("the run to start", async () =>
      (await jobsOf(lasting.name)).some(({ state }) => state === "active"),
    );
    await running.stop(5_000);
    worker = null;
    expect(sawStop).toBe(true);
    expect((await jobsOf(lasting.name)).map(({ state }) => state)).toContain("completed");
  });

  it("never retries nor dead-letters a run that failed: the next wake runs again", async () => {
    await started([failing]);
    await until("the run to fail", async () =>
      (await jobsOf(failing.name)).some(({ state }) => state === "failed"),
    );
    expect((await jobsOf(failing.name)).map(({ state }) => state)).not.toContain("retry");
    expect(await jobsOf(DEAD_LETTER_QUEUE)).toEqual([]);
  });
});
