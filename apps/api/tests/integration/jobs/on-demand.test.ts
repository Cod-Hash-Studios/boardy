import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { until } from "@app/testing/wait";
import { rowId } from "@app/types";
import { SECOND } from "@app/utils/time";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { runningJob } from "../../../src/common/job-context";
import { enqueue, organizationJob } from "../../../src/db/jobs";
import { journalEntries } from "../../../src/db/migration-journal";
import { rawRows } from "../../../src/db/returning";
import { withTransaction } from "../../../src/db/tenant";
import {
  JOBS_SCHEMA,
  migrateJobs,
  type OnDemandJobDeclaration,
  onDemandJob,
  retryDelayOf,
  startJobs,
} from "../../../src/integrations/pg-boss";
import { startWorker, type Worker } from "../../../src/jobs/start-worker";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import { grantTo } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";

const ran: { recordId: string; job: string | null; priority?: number }[] = [];
const PROBE_PAYLOAD = z.object({ recordId: rowId() });
const PROBE: OnDemandJobDeclaration<typeof PROBE_PAYLOAD> = {
  name: "probe-on-demand",
  payload: PROBE_PAYLOAD,
  failure: { retries: 0, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 60 },
  run: async ({ recordId }, { priority }) => {
    ran.push({ recordId, job: runningJob(), priority });
  },
};
const probe = onDemandJob(PROBE);

/** Never ends and ignores its signal, so pg-boss fails it at its timeout and its give-up still runs. */
const gaveUp: string[] = [];
const stuck = onDemandJob({
  name: "probe-stuck",
  payload: z.object({ recordId: rowId() }),
  failure: { retries: 0, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 1 },
  run: () => new Promise<void>(() => undefined),
  onGiveUp: async ({ recordId }) => {
    gaveUp.push(recordId);
  },
});

/** A job that always fails, retried with backoff from a long delay. */
const backingOff = onDemandJob({
  name: "probe-backoff",
  payload: z.object({ recordId: rowId() }),
  failure: { retries: 3, retryDelaySeconds: 100, backoff: true, timeoutSeconds: 60 },
  run: async () => {
    throw new Error("probe failure");
  },
});

/** The enqueuer's grant writes the payload's organization, and the run gets the stored one's grant. */
const granted: { organizationId: string; recordId: string }[] = [];
const ofOrganization = organizationJob({
  name: "probe-organization",
  payload: z.object({ organizationId: rowId(), recordId: rowId() }),
  failure: { retries: 0, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 60 },
  run: async (grant, { recordId }) => {
    granted.push({ organizationId: grant.organizationId, recordId });
  },
});

/** Keyed, so the same record's work is one job. */
const keyed = onDemandJob({ ...PROBE, key: ({ recordId }) => recordId });

const queued = async () =>
  rawRows<{ n: number }>(
    await db.execute(
      sql`select count(*)::int as n from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${probe.name}`,
    ),
  )[0]?.n ?? 0;

let worker: Worker | null = null;

// As each process does at its boot, outside any transaction.
sendsJobs([probe.name, stuck.name, backingOff.name, ofOrganization.name]);

beforeEach(async () => {
  await resetDb();
  await migrateJobs(jobsConnection(), [
    probe.name,
    stuck.name,
    backingOff.name,
    ofOrganization.name,
  ]);
  ran.length = 0;
  gaveUp.length = 0;
  granted.length = 0;
});

afterEach(async () => {
  await worker?.stop(1_000);
  worker = null;
});

describe("an on-demand job", () => {
  it("is enqueued with the transaction that asks for it, and not when it rolls back", async () => {
    const recordId = crypto.randomUUID();
    await withTransaction(async (tx) => {
      await enqueue(probe, [{ recordId }], tx);
      throw new Error("refused");
    }).catch(() => undefined);
    expect(await queued()).toBe(0);

    await withTransaction((tx) => enqueue(probe, [{ recordId }], tx));
    expect(await queued()).toBe(1);
  });

  it("is enqueued once under its key, however many times it is asked for", async () => {
    const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
    await withTransaction((tx) => enqueue(keyed, [{ recordId: first }, { recordId: first }], tx));
    await withTransaction((tx) => enqueue(keyed, [{ recordId: first }], tx));
    await withTransaction((tx) => enqueue(keyed, [{ recordId: second }], tx));
    expect(await queued()).toBe(2);
  });

  it("refuses a payload its schema does not hold, before anything is written", async () => {
    const refused = await withTransaction((tx) =>
      enqueue(probe, [{ recordId: "not an id" }], tx),
    ).catch((error: Error) => error.name);
    expect(refused).toBe("ZodError");
    expect(await queued()).toBe(0);
  });

  it("of an organization, stores the grant's organization over the payload's, and runs with its grant", async () => {
    const [organizationId, recordId] = [crypto.randomUUID(), crypto.randomUUID()];
    await withTransaction((tx) =>
      enqueue(
        ofOrganization,
        grantTo(organizationId),
        // A foreign organization does not compile; forced through, it is overwritten.
        [{ recordId, organizationId: crypto.randomUUID() } as { recordId: string }],
        tx,
      ),
    );
    const stored = rawRows<{ data: unknown }>(
      await db.execute(
        sql`select data from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${ofOrganization.name}`,
      ),
    );
    expect(stored.map((row) => row.data)).toEqual([{ organizationId, recordId }]);
    worker = startWorker({
      connection: jobsConnection(),
      db,
      entries: await journalEntries(new URL("../../../drizzle", import.meta.url).pathname),
      jobs: [],
      onDemand: [ofOrganization],
      port: 0,
      allowForeignHistory: false,
      pollingIntervalSeconds: 0.5,
    });
    await worker.started;
    await until("the job to run", async () => granted.length > 0);
    expect(granted).toEqual([{ organizationId, recordId }]);
  });

  it("is run by the worker as that job, its payload parsed", async () => {
    const recordId = crypto.randomUUID();
    await withTransaction((tx) => enqueue(probe, [{ recordId }], tx));
    worker = startWorker({
      connection: jobsConnection(),
      db,
      entries: await journalEntries(new URL("../../../drizzle", import.meta.url).pathname),
      jobs: [],
      onDemand: [probe],
      port: 0,
      allowForeignHistory: false,
      pollingIntervalSeconds: 0.5,
    });
    await worker.started;
    await until("the job to run", async () => ran.length > 0);
    expect(ran).toEqual([{ recordId, job: "probe-on-demand", priority: 0 }]);
  });

  it("is fetched as soon as it is written, and as soon as a run ends, never a polling interval later", async () => {
    const write = (recordIds: string[]) =>
      withTransaction((tx) =>
        enqueue(
          probe,
          recordIds.map((recordId) => ({ recordId })),
          tx,
        ),
      );
    const waited = Array.from({ length: 3 }, () => crypto.randomUUID());
    await write(waited);
    const waits: number[] = [];
    // Polled once an hour: whatever runs past the first job was not found by the polling.
    const jobs = await startJobs(
      jobsConnection(),
      [],
      {
        onError: () => undefined,
        onSucceeded: ({ waitedMs }) => waits.push(waitedMs ?? -1),
        onExhausted: () => undefined,
      },
      { pollingIntervalSeconds: 3_600, onDemand: [probe] },
    );
    try {
      await until("the jobs written before", async () => ran.length === waited.length);
      const written = crypto.randomUUID();
      await write([written]);
      await until("the job written since", async () => ran.length > waited.length);
      expect(ran.map(({ recordId }) => recordId).sort()).toEqual([...waited, written].sort());
      await until("each one's success", () => waits.length === ran.length);
      expect(waits.every((waitedMs) => waitedMs >= 0)).toBe(true);
    } finally {
      await jobs.stop(1_000);
    }
  });

  it("gives up once every attempt failed, even one whose work ignored its timeout", async () => {
    const recordId = crypto.randomUUID();
    await withTransaction((tx) => enqueue(stuck, [{ recordId }], tx));
    worker = startWorker({
      connection: jobsConnection(),
      db,
      entries: await journalEntries(new URL("../../../drizzle", import.meta.url).pathname),
      jobs: [],
      onDemand: [stuck],
      port: 0,
      allowForeignHistory: false,
      pollingIntervalSeconds: 0.5,
    });
    await worker.started;
    await until("the job's give-up to run", async () => gaveUp.length > 0, { timeoutMs: 4_000 });
    expect(gaveUp).toEqual([recordId]);
  });

  it("retries no sooner than retryDelayOf() says pg-boss waits, attempt after attempt", async () => {
    const recordId = crypto.randomUUID();
    await withTransaction((tx) => enqueue(backingOff, [{ recordId }], tx));
    worker = startWorker({
      connection: jobsConnection(),
      db,
      entries: await journalEntries(new URL("../../../drizzle", import.meta.url).pathname),
      jobs: [],
      onDemand: [backingOff],
      port: 0,
      allowForeignHistory: false,
      pollingIntervalSeconds: 0.5,
    });
    await worker.started;
    const row = async () =>
      rawRows<{ retries: number; state: string; waitMs: number }>(
        await db.execute(sql`select retry_count::int as retries, state::text as state,
          (extract(epoch from start_after - now()) * 1000)::float8 as "waitMs"
          from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${backingOff.name}`),
      )[0];
    for (const attempt of [1, 2]) {
      // pg-boss counts a retry when it starts it, so failed attempt `n` waits having counted `n - 1`.
      await until(
        `attempt ${attempt} to fail`,
        async () => {
          const { state, retries } = (await row()) ?? {};
          return state === "retry" && retries === attempt - 1;
        },
        { timeoutMs: 4_000 },
      );
      const failed = await row();
      // A second of slack, since this is read a moment after the failure.
      expect((failed?.waitMs ?? 0) + SECOND).toBeGreaterThanOrEqual(
        retryDelayOf(backingOff.failure, attempt),
      );
      // Brings the next attempt forward from minutes away.
      await db.execute(
        sql`update ${sql.identifier(JOBS_SCHEMA)}.job set start_after = now() where name = ${backingOff.name}`,
      );
    }
  });
});
