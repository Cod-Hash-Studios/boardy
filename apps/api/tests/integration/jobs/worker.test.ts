import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { until } from "@app/testing/wait";
import { LOG_MESSAGES } from "@app/utils/log-messages";
import { eq, sql } from "drizzle-orm";
import { createApp } from "../../../src/app";
import { defineHook } from "../../../src/common/hooks";
import { journalEntries } from "../../../src/db/migration-journal";
import { rawRows } from "../../../src/db/returning";
import { session } from "../../../src/db/schema";
import { JOBS_SCHEMA, type ScheduledJob } from "../../../src/integrations/pg-boss";
import { startWorker, type Worker } from "../../../src/jobs/start-worker";
import { workerJobs } from "../../../src/jobs/worker-jobs";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import { insertTestUser } from "../../helpers/factories";

const migrationsFolder = new URL("../../../drizzle", import.meta.url).pathname;
const entries = await journalEntries(migrationsFolder);

let worker: Worker | null = null;

function start(overrides: Partial<Parameters<typeof startWorker>[0]> = {}): Worker {
  worker = startWorker({
    connection: jobsConnection(),
    db,
    entries,
    jobs: workerJobs(),
    port: 0,
    allowForeignHistory: false,
    pollingIntervalSeconds: 0.5,
    ...overrides,
  });
  return worker;
}

const health = async (path: string) => {
  const response = await fetch(`http://127.0.0.1:${worker?.port}${path}`);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

const spies: { mockRestore: () => void }[] = [];

function captureLines(): string[] {
  const lines: string[] = [];
  const keep = (line: unknown) => {
    lines.push(String(line));
  };
  spies.push(
    spyOn(console, "log").mockImplementation(keep),
    spyOn(console, "warn").mockImplementation(keep),
    spyOn(console, "error").mockImplementation(keep),
  );
  return lines;
}

/** Reads either of the logger's formats. */
function recordsOf(lines: string[], msg: string): Record<string, unknown>[] {
  return lines
    .filter((line) => line.includes(` ${msg} {`) || line.includes(`"msg":"${msg}"`))
    .map((line) => JSON.parse(line.slice(line.indexOf("{"))) as Record<string, unknown>);
}

beforeEach(resetDb);

afterEach(async () => {
  await worker?.stop(1_000);
  worker = null;
  for (const spy of spies.splice(0)) spy.mockRestore();
});

describe("the worker", () => {
  it("schedules the cleanup daily, and reports ready once its jobs run", async () => {
    const { started } = start();
    await started;

    const schedules = (await worker?.jobs()?.schedules()) ?? [];
    expect(schedules.find(({ name }) => name === "cleanup")).toEqual({
      name: "cleanup",
      cron: "17 3 * * *",
      timezone: "UTC",
    });
    expect(await health("/health/live")).toMatchObject({ status: 200, body: { phase: "running" } });
    expect(await health("/health")).toMatchObject({
      status: 200,
      body: { status: "ok", phase: "running", db: "up" },
    });
  });

  it("drops at its start a schedule no job of its build declares", async () => {
    // A release that removed a job leaves its schedule in the database, where
    // pg-boss would keep enqueueing runs nothing works on.
    const retired = { ...(workerJobs()[0] as ScheduledJob), name: "retired", cron: "0 4 * * *" };
    await start({ jobs: [...workerJobs(), retired] }).started;
    expect((await worker?.jobs()?.schedules())?.map(({ name }) => name)).toContain("retired");
    await worker?.stop(1_000);

    await start().started;
    const names = (await worker?.jobs()?.schedules())?.map(({ name }) => name) ?? [];
    expect(names).not.toContain("retired");
    expect(names).toContain("cleanup");
  });

  it("runs the cleanup from the queue", async () => {
    const user = await insertTestUser();
    await db.insert(session).values({
      userId: user.id,
      token: "stale",
      expiresAt: new Date(Date.now() - 60_000),
    });
    await start().started;

    const lines = captureLines();
    const id = (await worker?.jobs()?.runNow("cleanup")) as string;
    await until(
      "the cleanup run to complete",
      async () => (await worker?.jobs()?.stateOf("cleanup", id)) === "completed",
    );
    expect(await db.select().from(session).where(eq(session.token, "stale"))).toEqual([]);
    // Both lines name the run, so a log drain can group one run's lines.
    await until("the success line", async () => recordsOf(lines, "job succeeded").length > 0);
    expect(recordsOf(lines, "cleanup ran")[0]).toMatchObject({ jobId: id, attempt: 1 });
    expect(recordsOf(lines, "job succeeded")[0]).toMatchObject({
      job: "cleanup",
      jobId: id,
      attempt: 1,
    });
  }, 15_000);

  it("names the run and the attempt of a job attempt that failed", async () => {
    let calls = 0;
    const lines = captureLines();
    await start({
      jobs: [
        {
          name: "flaky",
          cron: "0 0 1 1 *",
          run: async () => {
            calls += 1;
            if (calls === 1) throw new Error("first attempt fails");
          },
          failure: { retries: 1, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 60 },
        },
      ],
    }).started;

    const id = (await worker?.jobs()?.runNow("flaky")) as string;
    await until(
      "the retry to complete",
      async () => (await worker?.jobs()?.stateOf("flaky", id)) === "completed",
    );
    await until("the success line", async () => recordsOf(lines, "job succeeded").length > 0);
    expect(recordsOf(lines, "job attempt failed")[0]).toMatchObject({
      job: "flaky",
      jobId: id,
      attempt: 1,
    });
    expect(recordsOf(lines, "job succeeded")[0]).toMatchObject({
      job: "flaky",
      jobId: id,
      attempt: 2,
    });
  }, 15_000);

  it("stores a failed attempt without its statement's bound parameters", async () => {
    // pg-boss stores what a job throws in its `output`, so a raw DrizzleQueryError would keep its parameters.
    const secret = "ada@example.com";
    captureLines();
    await start({
      jobs: [
        {
          name: "leaky",
          cron: "0 0 1 1 *",
          run: async () => {
            throw new Error(`Failed query: select 1 where email = $1\nparams: ${secret}`);
          },
          failure: { retries: 0, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 60 },
        },
      ],
    }).started;

    const id = (await worker?.jobs()?.runNow("leaky")) as string;
    await until(
      "the attempt to fail",
      async () => (await worker?.jobs()?.stateOf("leaky", id)) === "failed",
    );
    const [stored] = rawRows<{ output: unknown }>(
      await db.execute(sql`select output from ${sql.identifier(JOBS_SCHEMA)}.job where id = ${id}`),
    );
    expect(JSON.stringify(stored?.output)).toContain("select 1 where email");
    expect(JSON.stringify(stored?.output)).not.toContain(secret);
  });

  /**
   * The dead-man's switch. Readiness stays up so a deploy that repairs the job
   * is not refused, and the metrics the monitor reads say `degraded`, which is the alert path.
   */
  it("names a job none of whose runs succeeded within twice its period", async () => {
    const lines = captureLines();
    const everyMinute = {
      name: "every-minute",
      cron: "* * * * *",
      run: async () => undefined,
      failure: { retries: 0 as const, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 60 },
    };
    const TOKEN = "worker-metrics-test-token-000000000000000";
    await start({ jobs: [everyMinute], heartbeatCheckMs: 50, monitorToken: TOKEN }).started;
    const metrics = async () =>
      (await (
        await fetch(`http://127.0.0.1:${worker?.port}/internal/metrics`, {
          headers: { "x-monitor-token": TOKEN },
        })
      ).json()) as Record<string, unknown>;

    // A queue just created is on schedule, and has no success yet.
    expect(await health("/health/jobs")).toMatchObject({ status: 200, body: { overdue: [] } });
    expect(await metrics()).toMatchObject({ status: "ok", overdue: [] });
    const [before] = (await worker?.jobs()?.heartbeats()) ?? [];
    expect(before).toMatchObject({ name: "every-minute", periodMs: 60_000, lastSucceededAt: null });

    // The watchdog reads heartbeats through this object, so wrapping it counts its checks.
    const running = worker?.jobs();
    if (!running) throw new Error("the jobs should be running");
    const read = running.heartbeats;
    let checks = 0;
    running.heartbeats = () => {
      checks += 1;
      return read();
    };
    const OVERDUE = LOG_MESSAGES.jobOverdue;
    try {
      // Three minutes on, with no run succeeded: more than twice its period.
      setSystemTime(new Date(Date.now() + 3 * 60_000));
      expect(await health("/health/jobs")).toMatchObject({
        status: 503,
        body: { status: "overdue", overdue: [{ job: "every-minute", lastSucceededAt: null }] },
      });
      expect(await health("/health")).toMatchObject({ status: 200 });
      expect(await metrics()).toMatchObject({ status: "degraded", overdue: ["every-minute"] });
      await until("the overdue report", async () => recordsOf(lines, OVERDUE).length > 0);
      // Reported once per episode, however often the check runs.
      const seen = checks;
      await until("three more checks", async () => checks >= seen + 3);
      expect(recordsOf(lines, OVERDUE)).toHaveLength(1);
      // The message is constant; what varies goes in fields.
      const [report] = recordsOf(lines, OVERDUE);
      expect(report).toMatchObject({ job: "every-minute", overdueSince: expect.any(String) });
      expect(report).not.toHaveProperty("lastSucceededAt");
    } finally {
      setSystemTime();
    }
    await until(
      "the recovery line",
      async () => recordsOf(lines, LOG_MESSAGES.jobBackOnSchedule).length > 0,
    );

    const id = (await worker?.jobs()?.runNow("every-minute")) as string;
    await until(
      "the run to complete",
      async () => (await worker?.jobs()?.stateOf("every-minute", id)) === "completed",
    );
    const [after] = (await worker?.jobs()?.heartbeats()) ?? [];
    expect(after?.lastSucceededAt).toBeInstanceOf(Date);
    expect(await metrics()).toMatchObject({ status: "ok", overdue: [] });

    // Unreadable heartbeats mean unknown, never on schedule.
    running.heartbeats = () => Promise.reject(new Error("permission denied for schema pgboss"));
    expect(await metrics()).toMatchObject({ status: "degraded", overdue: null });
  }, 15_000);

  it("stays alive and unready while the database lacks its migrations", async () => {
    const { started } = start({
      entries: [...entries, { tag: "9999_not_yet_applied", when: 4_102_444_800_000 }],
      schemaPollMs: 20,
      schemaBoundMs: 1_000,
    });

    // The first poll names what is missing; until it answers, `/health` is 503 without it.
    await until("the gate to name what it waits for", async () => {
      const { status, body } = await health("/health");
      return status === 503 && "awaiting" in body;
    });
    expect(await health("/health/live")).toMatchObject({ status: 200 });
    expect(await health("/health")).toMatchObject({
      status: 503,
      body: { phase: "waiting for the schema", awaiting: "migration 9999_not_yet_applied" },
    });
    expect(worker?.jobs()).toBeNull();
    await expect(started).rejects.toThrow("still lacks migration 9999_not_yet_applied");
  });
});

/** Without the token, `/internal/metrics` answers as an unserved path, as the API's does (`metrics.test.ts`). */
describe("the worker's metrics", () => {
  const TOKEN = "worker-metrics-test-token-000000000000000";

  const answerOf = async (path: string, method: string, headers: Record<string, string>) => {
    const response = await fetch(`http://127.0.0.1:${worker?.port}${path}`, { method, headers });
    const shown = [...response.headers.entries()]
      .filter(([name]) => name !== "date")
      .sort(([a], [b]) => a.localeCompare(b));
    return { status: response.status, headers: shown, body: await response.text() };
  };

  it("answers every method without the token as a path it does not serve", async () => {
    start({ monitorToken: TOKEN });
    const refused: Record<string, string>[] = [
      {},
      { "x-monitor-token": "x".repeat(TOKEN.length) },
      { "x-monitor-token": `${TOKEN}0` },
    ];
    for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      for (const headers of refused) {
        const unknown = await answerOf("/internal/nothing-here", method, headers);
        expect(unknown.status).toBe(404);
        expect(await answerOf("/internal/metrics", method, headers)).toEqual(unknown);
      }
    }
  });

  it("serves no metrics when MONITOR_TOKEN is unset", async () => {
    start();
    const answer = await answerOf("/internal/metrics", "GET", { "x-monitor-token": TOKEN });
    expect(answer).toEqual(await answerOf("/internal/nothing-here", "GET", {}));
  });

  it("answers the metrics the monitor reads, its queue's depth and oldest job's age", async () => {
    // Polled once a minute, so the run enqueued below stays due in its queue.
    const { started } = start({
      monitorToken: TOKEN,
      release: "f3128de",
      pollingIntervalSeconds: 60,
    });
    await started;
    expect(await worker?.jobs()?.runNow("cleanup")).not.toBeNull();
    const response = await fetch(`http://127.0.0.1:${worker?.port}/internal/metrics`, {
      headers: { "x-monitor-token": TOKEN },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown> & {
      queue: { depth: number; oldestAgeSeconds: number | null };
    };
    expect(body).toMatchObject({ status: "ok", version: "f3128de", database: { connected: true } });
    expect(body.queue.depth).toBeGreaterThanOrEqual(1);
    expect(body.queue.oldestAgeSeconds).toBeGreaterThanOrEqual(0);
    expect(typeof body.eventLoopLagMs).toBe("number");
  });
});

describe("module hooks", () => {
  it("are registered by the API and by the worker, each refusing to boot with one empty", () => {
    const hook = defineHook<() => void>("test.bothProcesses");
    try {
      expect(() => createApp({ logger: false })).toThrow(/test\.bothProcesses/);
      expect(() => start()).toThrow(/test\.bothProcesses/);
    } finally {
      hook.set(() => undefined);
    }
  });
});
