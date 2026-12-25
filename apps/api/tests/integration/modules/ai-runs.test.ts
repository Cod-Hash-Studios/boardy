import { afterAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { HOUR, SECOND } from "@app/utils/time";
import { eq, sql } from "drizzle-orm";
import { type AttemptOf, runAsJob } from "../../../src/common/job-context";
import { aiActions, aiReservations, aiRuns } from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { createObjectStore } from "../../../src/integrations/object-storage";
import {
  AiFailed,
  AiRefused,
  type AiRunOutcome,
  createAiRunDoor,
  type RunDeps,
  transcriptionTask,
} from "../../../src/modules/ai";
import { AI_ADAPTERS } from "../../../src/modules/ai/adapters";
import { aiMaintenance } from "../../../src/modules/ai/maintenance";
import { AI_ENDPOINTS } from "../../../src/modules/ai/policy";
import type { AiPrice } from "../../../src/modules/ai/prices";
import { claimDueRuns } from "../../../src/modules/ai/queries";
import { CALLBACK_PATHS, callbackToken } from "../../../src/modules/ai/runs";
import { PROBE_LINE, PROBE_TASK, probePolicy } from "../../helpers/ai";
import { startTranscriptionStandIn } from "../../helpers/ai-stand-in";
import { db, resetDb } from "../../helpers/db";
import { grantTo, insertTestOrganization, insertTestUser } from "../../helpers/factories";
import { startStorageStandIn } from "../../helpers/storage-stand-in";

/**
 * Long runs through the real AssemblyAI adapter and its loopback stand-in,
 * which fetches audio from a URL the S3 stand-in signed.
 */
const vendor = startTranscriptionStandIn();
const objects = startStorageStandIn();
afterAll(async () => {
  await vendor.stop();
  await objects.stop();
});

const line = {
  ...PROBE_LINE,
  capability: "transcription",
  endpoint: "aai",
  model: vendor.model,
  settings: { temperature: null },
  limits: {
    maxInputBytes: 1_000,
    maxOutput: 3_600,
    answerBytes: 1024 * 1024,
    deadlineMs: 5 * SECOND,
    runDeadlineMs: HOUR,
  },
} as unknown as typeof PROBE_LINE;
/** $0.21 an hour, as AssemblyAI's price. */
const PRICES: AiPrice[] = [
  {
    endpoint: "aai",
    model: vendor.model,
    unit: "audio_seconds",
    inMicrosPerMillion: 58_333_334,
    outMicrosPerMillion: 0,
    currency: "USD",
    version: "aai/1",
  },
];
const SECRET = "a-callback-secret-of-thirty-two-chars-at-least";
const ORIGIN = "https://app.example.test";

let settled: { subjectId: string; outcome: AiRunOutcome<"transcription"> }[] = [];

function depsWith(
  overrides: Partial<(typeof PROBE_LINE)["limits"]> = {},
  budget = 1_000_000,
): RunDeps {
  return {
    policy: probePolicy({ ...line, limits: { ...line.limits, ...overrides } }, budget),
    endpoints: {
      ...AI_ENDPOINTS,
      aai: { vendor: "assemblyai", baseUrl: vendor.url },
    },
    prices: PRICES,
    adapters: AI_ADAPTERS,
    keys: { aai: vendor.key },
    production: false,
    callback: { origin: ORIGIN, secret: SECRET },
    settlers: () => ({
      [PROBE_TASK]: async (_grant, subjectId, outcome) => {
        settled.push({ subjectId, outcome });
      },
    }),
  };
}

const task = transcriptionTask(
  {
    name: PROBE_TASK,
    prompt: { task: PROBE_TASK, version: 1, instructions: "" },
    personalData: false,
  },
  depsWith().policy,
);

let organizationId = "";
let userId = "";
let jobs = 0;
let audioUrl = "";

beforeEach(async () => {
  await resetDb();
  vendor.reset();
  objects.reset();
  settled = [];
  const user = await insertTestUser();
  userId = user.id;
  organizationId = (await insertTestOrganization(user.id)).id;
  const store = createObjectStore(objects.config);
  await store.put("probe/audio", new Uint8Array([1, 2, 3, 4]), "audio/wav");
  audioUrl = await store.signedUrl("probe/audio", 60, "audio/wav");
});

function asJob<T>(work: () => Promise<T>): Promise<T> {
  const run: AttemptOf = { jobId: crypto.randomUUID(), attempt: ++jobs };
  return runAsJob("ai-probe", work, null, run);
}

const SUBJECT = "4f6c2b1a-8d3e-4c5b-9a7f-1e2d3c4b5a69";
const start = (door = createAiRunDoor(depsWith()), bytes = 4) =>
  asJob(() =>
    door.transcription.start({
      task,
      caller: { grant: grantTo(organizationId), userId },
      subjectId: SUBJECT,
      input: { audio: { url: audioUrl, bytes, mediaType: "audio/wav" }, language: null },
    }),
  );
const runRow = async () => (await db.select().from(aiRuns))[0];
const actions = () => db.select().from(aiActions);
const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "done",
    (error) =>
      error instanceof AiFailed
        ? error.failure
        : error instanceof AiRefused
          ? error.refusal
          : `${error}`,
  );
/** Asks the organization's deletion: no one's at once, before any purge. */
const deleteOrganization = () => db.execute(sql`update organization set deleted_at = now()`);
/** Moves a run's next check into the past, as the database's clock would. */
const due = () => db.execute(sql`update ai_runs set next_check_at = now() - interval '1 second'`);
/** Moves a start that got no answer past its own deadline. */
const startLapsed = () =>
  db.execute(sql`update ai_runs set deadline_at = now() - interval '1 second'`);
/** Moves a running run past its deadline: started longer ago than its run may take. */
const runLapsed = () =>
  db.execute(sql`update ai_runs set
    created_at = now() - make_interval(secs => run_seconds + 1),
    deadline_at = now() - interval '1 second'`);

describe("a long run", () => {
  it("is started once, its vendor's job id stored before any wait, its cost reserved for its longest audio", async () => {
    expect(await start()).toBe("started");
    const run = await runRow();
    const [jobId] = [...vendor.transcripts.keys()];
    expect(run?.status).toBe("running");
    expect(run?.vendorJobId).toBe(jobId as string);
    // The vendor fetched the audio from the signed URL, and was asked to call back.
    const asked = vendor.transcripts.get(jobId as string);
    expect(asked?.audio).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(asked?.body.webhook_url).toBe(`${ORIGIN}${CALLBACK_PATHS.assemblyai}`);
    expect(asked?.body.webhook_auth_header_value).toBe(callbackToken(SECRET, run?.id as string));
    const [reservation] = await db.select().from(aiReservations);
    expect(reservation?.amountMicros).toBe(Math.ceil((3_600 * 58_333_334) / 1_000_000));
    // Its deadline is its run's, an hour from its start, which its reservation outlives.
    const [deadline] = await db
      .select({
        inSeconds: sql<number>`extract(epoch from ${aiRuns.deadlineAt} - now())::int`,
        beforeExpiry: sql<boolean>`${aiRuns.deadlineAt} < (select expires_at from ai_reservations)`,
      })
      .from(aiRuns);
    expect(deadline?.inSeconds).toBeGreaterThan(3_590);
    expect(deadline?.inSeconds).toBeLessThanOrEqual(3_600);
    expect(deadline?.beforeExpiry).toBe(true);
    // Its transcription stops, and is billed, at the line's bound.
    expect(asked?.body.audio_end_at).toBe(3_600_000);
    // A retried start finds it and asks the vendor nothing.
    expect(await start()).toBe("started_before");
    expect(vendor.sent.submit).toBe(1);
  });

  it("is deferred while processing, then settled once at the seconds billed, its vendor's copy deleted", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    const run = await runRow();
    vendor.script({ kind: "processing" });
    await asJob(() => door.checkRun(grantTo(organizationId), run?.id as string));
    expect((await runRow())?.checks).toBe(1);
    expect(settled).toEqual([]);
    await asJob(() => door.checkRun(grantTo(organizationId), run?.id as string));
    await asJob(() => door.checkRun(grantTo(organizationId), run?.id as string));
    expect((await runRow())?.status).toBe("settled");
    expect(settled).toEqual([
      {
        subjectId: SUBJECT,
        outcome: {
          answered: {
            segments: [
              { startMs: 0, endMs: 900, text: "Hello world." },
              { startMs: 3_000, endMs: 4_000, text: "Second sentence." },
            ],
            durationSeconds: 4,
            language: "en",
          },
        },
      },
    ]);
    const [action] = await actions();
    expect(action).toMatchObject({
      outcome: "answered",
      unit: "audio_seconds",
      unitsIn: 4,
      costMicros: Math.ceil((4 * 58_333_334) / 1_000_000),
      priceVersion: "aai/1",
      modelAnswered: vendor.model,
    });
    expect(await db.select().from(aiReservations)).toEqual([]);
    expect(vendor.sent.delete).toBe(1);
  });

  it("whose price changed while it ran settles what the vendor billed at the price it was reserved at", async () => {
    await start();
    const run = await runRow();
    const [reservation] = await db.select().from(aiReservations);
    // The next release prices the model under a new version, ten times dearer: the run's is gone.
    const repriced = {
      ...depsWith(),
      prices: PRICES.map((price) => ({
        ...price,
        inMicrosPerMillion: price.inMicrosPerMillion * 10,
        version: "aai/2",
      })),
    };
    await asJob(() =>
      createAiRunDoor(repriced).checkRun(grantTo(organizationId), run?.id as string),
    );
    expect((await runRow())?.status).toBe("settled");
    const [action] = await actions();
    // The four seconds billed, at the reserved rate: neither the hour reserved nor the new price.
    expect(action).toMatchObject({
      outcome: "answered",
      unitsIn: 4,
      costMicros: Math.ceil((4 * 58_333_334) / 1_000_000),
      priceVersion: "aai/1",
    });
    expect(action?.costMicros).toBeLessThan(reservation?.amountMicros as number);
  });

  it("resumes on a restarted worker by its poller's check, never started again", async () => {
    await start();
    // Another process, nothing of the first in memory: the row is all it has.
    const restarted = createAiRunDoor(depsWith());
    await due();
    expect(await asJob(() => restarted.pollDueRuns())).toBe(1);
    expect((await runRow())?.status).toBe("settled");
    expect(vendor.sent.submit).toBe(1);
    expect(settled).toHaveLength(1);
  });

  it("whose start the vendor refused is gone with its reservation, and a retry asks afresh", async () => {
    vendor.scriptSubmit({ kind: "status", status: 503 });
    expect(await failureOf(start())).toBe("unavailable");
    expect(await db.select().from(aiRuns)).toEqual([]);
    expect(await db.select().from(aiReservations)).toEqual([]);
    expect((await actions()).map((a) => a.failure)).toEqual(["unavailable"]);
    expect(await start()).toBe("started");
    expect(vendor.sent.submit).toBe(2);
  });

  it("whose start got no answer is never asked again: past its start's deadline it fails timeout at the cost reserved", async () => {
    const door = createAiRunDoor(depsWith({ deadlineMs: 200 }));
    vendor.scriptSubmit({ kind: "hang" });
    expect(await failureOf(start(door))).toBe("timeout");
    expect((await runRow())?.status).toBe("submitting");
    // Its start's deadline not passed: the vendor may still answer it.
    expect(await start(door)).toBe("started_before");
    expect(settled).toEqual([]);
    await startLapsed();
    expect(await start(door)).toBe("started_before");
    expect(vendor.sent.submit).toBe(1);
    expect(settled).toEqual([{ subjectId: SUBJECT, outcome: { failed: "timeout" } }]);
    const [action] = await actions();
    expect(action?.failure).toBe("timeout");
    expect(action?.costMicros).toBe(Math.ceil((3_600 * 58_333_334) / 1_000_000));
  });

  it("is checked, not timed out, once its start's deadline passed: a running run's deadline is its own", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    // A start's deadline, a request's and a minute, long past: the run is still the vendor's.
    await db.execute(sql`update ai_runs set next_check_at = now() - interval '1 second',
      created_at = now() - interval '10 minutes', deadline_at = now() + interval '50 minutes'`);
    expect(await door.pollDueRuns()).toBe(1);
    expect(vendor.sent.check).toBe(1);
    expect(settled.map(({ outcome }) => "answered" in outcome)).toEqual([true]);
  });

  it("fails timeout once its deadline passed, its vendor's copy deleted", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    await runLapsed();
    expect(await door.pollDueRuns()).toBe(1);
    expect(settled).toEqual([{ subjectId: SUBJECT, outcome: { failed: "timeout" } }]);
    expect(vendor.sent.check).toBe(0);
    expect(vendor.sent.delete).toBe(1);
    expect((await runRow())?.discardedAt).not.toBeNull();
  });

  it("whose start hung is settled by the poller once its start's deadline passed", async () => {
    const door = createAiRunDoor(depsWith({ deadlineMs: 200 }));
    vendor.scriptSubmit({ kind: "hang" });
    expect(await failureOf(start(door))).toBe("timeout");
    // Not due yet: the start may still be answered.
    expect(await door.pollDueRuns()).toBe(0);
    await startLapsed();
    expect(await door.pollDueRuns()).toBe(1);
    expect(settled).toEqual([{ subjectId: SUBJECT, outcome: { failed: "timeout" } }]);
    // A second poll finds nothing: settled, no vendor's copy to discard.
    expect(await door.pollDueRuns()).toBe(0);
  });

  it("whose refused discard is warned of by the poll that asked, once, and not by a check outside a poll", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    vendor.scriptDiscard(503, 503);
    const id = (await runRow())?.id as string;
    const warned: string[] = [];
    const spy = spyOn(console, "warn").mockImplementation((line: unknown) => {
      warned.push(String(line));
    });
    const kept = () =>
      warned.filter((line) => line.includes("an outside deletion was not confirmed, asked again"));
    try {
      // A callback's check: refused, counted by no poll.
      await asJob(() => door.checkRun(grantTo(organizationId), id));
      expect(kept()).toEqual([]);
      // The next poll asks again, and warns of its own refusal alone.
      expect(await door.pollDueRuns()).toBe(1);
      expect(kept()).toHaveLength(1);
      expect(kept()[0]).toContain('"count":1');
      // Confirmed now: the poll after warns of nothing.
      await db.execute(sql`update ai_runs set lease_until = null`);
      expect(await door.pollDueRuns()).toBe(1);
      expect(kept()).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
    expect((await runRow())?.discardedAt).not.toBeNull();
  });

  it("whose discard failed after it settled is discarded by a later poll", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    // The settlement commits; the vendor's delete then fails, as a crash there would leave it.
    vendor.scriptDiscard(503);
    const id = (await runRow())?.id as string;
    await asJob(() => door.checkRun(grantTo(organizationId), id));
    expect(await runRow()).toMatchObject({ status: "settled", discardedAt: null });
    expect(await door.pollDueRuns()).toBe(1);
    expect((await runRow())?.discardedAt).not.toBeNull();
    expect(vendor.sent.delete).toBe(2);
    expect(settled).toHaveLength(1);
  });

  it("of a deleted organization is checked no more, its vendor's copy still discarded", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    const checks = vendor.sent.check;
    await deleteOrganization();
    await due();
    expect(await door.pollDueRuns()).toBe(0);
    expect(vendor.sent.check).toBe(checks);
    expect((await runRow())?.status).toBe("running");

    await db.execute(sql`update organization set deleted_at = null`);
    vendor.scriptDiscard(503);
    const id = (await runRow())?.id as string;
    await asJob(() => door.checkRun(grantTo(organizationId), id));
    expect(await runRow()).toMatchObject({ status: "settled", discardedAt: null });
    await deleteOrganization();
    expect(await door.pollDueRuns()).toBe(1);
    expect((await runRow())?.discardedAt).not.toBeNull();
  });

  it("whose discard never came is given up past the vendor's retention, logged as an error", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    vendor.scriptDiscard(503);
    const id = (await runRow())?.id as string;
    await asJob(() => door.checkRun(grantTo(organizationId), id));
    await db.execute(sql`update ai_runs set settled_at = now() - interval '31 days'`);
    const errors: string[] = [];
    const spy = spyOn(console, "error").mockImplementation((line: unknown) => {
      errors.push(String(line));
    });
    try {
      expect(await door.pollDueRuns()).toBe(0);
    } finally {
      spy.mockRestore();
    }
    expect(
      errors.filter(
        (line) =>
          line.includes("was never confirmed, and is left") &&
          line.includes(`"what":"a vendor's copy of a run"`),
      ),
    ).toHaveLength(1);
    expect((await runRow())?.discardAbandonedAt).not.toBeNull();
    expect(vendor.sent.delete).toBe(1);
  });

  it("is checked before any discard is asked: a claim takes due checks first", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    vendor.scriptDiscard(503);
    const first = (await runRow())?.id as string;
    await asJob(() => door.checkRun(grantTo(organizationId), first));
    // The settled one sorts first by its id: the claim takes the due check all the same.
    await db.execute(
      sql`update ai_runs set id = '00000000-0000-4000-8000-000000000000' where id = ${first}`,
    );
    const second = await asJob(() =>
      door.transcription.start({
        task,
        caller: { grant: grantTo(organizationId), userId },
        subjectId: "6a2f0c1d-3b4e-4d5f-8a9b-0c1d2e3f4a5b",
        input: { audio: { url: audioUrl, bytes: 4, mediaType: "audio/wav" }, language: null },
      }),
    );
    expect(second).toBe("started");
    await due();
    const claimed = await withTransaction((tx) => claimDueRuns(1, 60, tx));
    const [running] = await db.select().from(aiRuns).where(eq(aiRuns.status, "running"));
    expect(claimed.map(({ id }) => id)).toEqual([running?.id as string]);
  });

  it("is deleted past its retention once nothing of it is due", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    const id = (await runRow())?.id as string;
    await asJob(() => door.checkRun(grantTo(organizationId), id));
    expect((await runRow())?.discardedAt).not.toBeNull();
    const [cleanup] = aiMaintenance().filter(({ label }) => label === "settled AI runs deleted");
    expect(await cleanup?.run()).toBe(0);
    await db.execute(sql`update ai_runs set settled_at = now() - interval '91 days'`);
    expect(await cleanup?.run()).toBe(1);
    expect(await db.select().from(aiRuns)).toEqual([]);
  });

  it("whose audio ran past its line's bound is billed to the bound", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    vendor.script({ kind: "completed", seconds: 5_000 });
    const id = (await runRow())?.id as string;
    await asJob(() => door.checkRun(grantTo(organizationId), id));
    const [action] = await actions();
    expect(action?.unitsIn).toBe(3_600);
    expect(action?.costMicros).toBe(Math.ceil((3_600 * 58_333_334) / 1_000_000));
  });

  it("whose vendor failed it is settled failed, at no cost", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    vendor.script({ kind: "error" });
    const id = (await runRow())?.id as string;
    await asJob(() => door.checkRun(grantTo(organizationId), id));
    expect(settled).toEqual([{ subjectId: SUBJECT, outcome: { failed: "failed" } }]);
    expect((await actions())[0]?.costMicros).toBe(0);
    // Failed or not, the vendor's copy goes.
    expect(vendor.sent.delete).toBe(1);
  });

  it("whose check is throttled waits what the vendor asked", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    vendor.script({ kind: "status", status: 429, headers: { "retry-after": "3600" } });
    const id = (await runRow())?.id as string;
    await asJob(() => door.checkRun(grantTo(organizationId), id));
    const [row] = await db
      .select({ later: sql<boolean>`${aiRuns.nextCheckAt} > now() + interval '59 minutes'` })
      .from(aiRuns);
    expect(row?.later).toBe(true);
    expect(settled).toEqual([]);
  });
});

describe("a long run's callback", () => {
  const callbackOf = (token: string, transcriptId: string) => ({
    body: JSON.stringify({ transcript_id: transcriptId, status: "completed" }),
    headers: new Headers({ "x-run-token": token, "content-type": "application/json" }),
  });

  it("enqueues its run's check when its token holds and names the run's job", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    const run = await runRow();
    const checked: string[] = [];
    const enqueue = async (_grant: unknown, runId: string) => {
      checked.push(runId);
    };
    const { body, headers } = callbackOf(
      callbackToken(SECRET, run?.id as string),
      run?.vendorJobId as string,
    );
    expect(await door.receiveRunCallback("assemblyai", body, headers, enqueue)).toBe("accepted");
    expect(checked).toEqual([run?.id as string]);
  });

  it("finds no run of a deleted organization: acknowledged, nothing enqueued, no job id adopted", async () => {
    vendor.scriptSubmit({ kind: "hang" });
    const door = createAiRunDoor(depsWith({ deadlineMs: 200 }));
    expect(await failureOf(start(door))).toBe("timeout");
    const run = await runRow();
    await deleteOrganization();
    const enqueue = async () => {
      throw new Error("nothing is enqueued");
    };
    const { body, headers } = callbackOf(callbackToken(SECRET, run?.id as string), "a-job");
    expect(await door.receiveRunCallback("assemblyai", body, headers, enqueue)).toBe("accepted");
    expect(await runRow()).toMatchObject({ status: "submitting", vendorJobId: null });
  });

  it("refuses a token made of another secret, or naming another job", async () => {
    const door = createAiRunDoor(depsWith());
    await start(door);
    const run = await runRow();
    const enqueue = async () => {
      throw new Error("nothing is enqueued");
    };
    const forged = callbackOf(
      callbackToken("another-secret", run?.id as string),
      run?.vendorJobId as string,
    );
    expect(await door.receiveRunCallback("assemblyai", forged.body, forged.headers, enqueue)).toBe(
      "unsigned",
    );
    const other = callbackOf(callbackToken(SECRET, run?.id as string), "another-job");
    expect(await door.receiveRunCallback("assemblyai", other.body, other.headers, enqueue)).toBe(
      "unsigned",
    );
    const bare = { body: "{}", headers: new Headers() };
    expect(await door.receiveRunCallback("assemblyai", bare.body, bare.headers, enqueue)).toBe(
      "unsigned",
    );
  });
});

describe("the gate of a long run", () => {
  it("refuses audio past its line's bound, and a budget its reservation would pass, with no reservation and no vendor asked", async () => {
    expect(await failureOf(start(createAiRunDoor(depsWith()), 2_000))).toBe("too_large");
    expect(await failureOf(start(createAiRunDoor(depsWith({}, 100))))).toBe("over_budget");
    expect(vendor.sent.submit).toBe(0);
    expect(await db.select().from(aiReservations)).toEqual([]);
    expect(await db.select().from(aiRuns).where(eq(aiRuns.subjectId, SUBJECT))).toEqual([]);
    expect((await actions()).map(({ outcome, refusal }) => [outcome, refusal]).sort()).toEqual([
      ["refused", "over_budget"],
      ["refused", "too_large"],
    ]);
  });
});
