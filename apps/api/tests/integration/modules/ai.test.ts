import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { until } from "@app/testing/wait";
import { rowId } from "@app/types";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { type AttemptOf, runAsJob } from "../../../src/common/job-context";
import { rawRows } from "../../../src/db/returning";
import { aiActions, aiBudgets, aiReservations } from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import {
  AiFailed,
  AiRefused,
  aiJob,
  aiMonthlyTotals,
  createAiDoor,
  type DoorDeps,
  structuredTask,
} from "../../../src/modules/ai";
import { aiMaintenance } from "../../../src/modules/ai/maintenance";
import { AI_POLICY } from "../../../src/modules/ai/policy";
import { systemInstructions } from "../../../src/modules/ai/prompts";
import { committedThisMonth, insertReservation } from "../../../src/modules/ai/queries";
import { onStandIn, type PROBE_LINE, PROBE_TASK, probePolicy, standInDeps } from "../../helpers/ai";
import { startAiStandIn } from "../../helpers/ai-stand-in";
import { db, resetDb, whileLocked } from "../../helpers/db";
import { grantTo, insertTestOrganization, insertTestUser } from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { giveUpForTest, runJobForTest } from "../../helpers/jobs";
import { aiIsolation } from "./ai.isolation";

/** Calls go through the real adapter to the loopback stand-in. */
const standIn = startAiStandIn();
afterAll(() => standIn.stop());

const MODEL = standIn.models[0] as string;
// An endpoint of the test's own, which the door's deps name beside the template's.
const line = onStandIn(standIn);

const policyWith = (overrides: Partial<typeof PROBE_LINE> = {}, budget = 1_000_000) =>
  probePolicy({ ...line, ...overrides }, budget);

const depsWith = (deps: Partial<DoorDeps> = {}): DoorDeps =>
  standInDeps(standIn, policyWith(), deps);

const doorWith = (deps: Partial<DoorDeps> = {}) => createAiDoor(depsWith(deps));

const task = structuredTask(
  {
    name: PROBE_TASK,
    prompt: { task: PROBE_TASK, version: 3, instructions: "Summarise the note in lines." },
    personalData: false,
    sends: ["note"],
    declines: ["no_content"],
    answer: z.strictObject({ summary: z.array(z.string().max(80)).max(3) }),
  },
  policyWith(),
);

let organizationId = "";
let userId = "";
let jobs = 0;

beforeEach(async () => {
  await resetDb();
  standIn.reset();
  const user = await insertTestUser();
  userId = user.id;
  organizationId = (await insertTestOrganization(user.id)).id;
});

/** `work` as an attempt of the job `ai-probe`, each call a run of its own. */
function asJob<T>(work: () => Promise<T>, signal: AbortSignal | null = null): Promise<T> {
  const run: AttemptOf = { jobId: crypto.randomUUID(), attempt: ++jobs };
  return runAsJob("ai-probe", work, signal, run);
}

const MATERIAL = "The meeting with Ada Example moved to Tuesday.";
const extract = (door = doorWith(), material = { note: MATERIAL }) =>
  door.structured({
    task,
    caller: { grant: grantTo(organizationId), userId },
    input: { material, language: "material" },
  });

const ledger = () => db.select().from(aiActions);
const reservations = () => db.select().from(aiReservations);
const failureOf = (error: unknown) =>
  error instanceof AiRefused ? error.refusal : error instanceof AiFailed ? error.failure : error;

describe("an answered action", () => {
  it("is the answer, priced and recorded once, its ledger row holding nothing the model read or wrote", async () => {
    standIn.script({
      kind: "answer",
      content: JSON.stringify({ answer: { summary: ["Moved to Tuesday."] }, declined: null }),
      usage: { prompt: 40, completion: 10 },
    });
    expect(await asJob(() => extract())).toEqual({ answer: { summary: ["Moved to Tuesday."] } });

    const [row, ...rest] = await ledger();
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      organizationId,
      actorUserId: userId,
      job: "ai-probe",
      task: PROBE_TASK,
      capability: "structured",
      vendor: "openai-compatible",
      host: new URL(standIn.url).host,
      modelAsked: MODEL,
      modelAnswered: MODEL,
      policyVersion: AI_POLICY.version,
      promptVersion: 3,
      outcome: "answered",
      unit: "tokens",
      unitsIn: 40,
      unitsOut: 10,
      costMicros: 60,
      currency: "USD",
      priceVersion: "stand-in/1",
    });
    expect(row?.outputHash).toMatch(/^[0-9a-f]{64}$/);
    // The material and the answer are on no column of the ledger.
    expect(JSON.stringify(row)).not.toContain("Tuesday");
    expect(await reservations()).toEqual([]);
  });

  it("sends the material apart from the instructions", async () => {
    standIn.script({
      kind: "answer",
      content: JSON.stringify({ answer: { summary: [] }, declined: null }),
    });
    await asJob(() => extract());
    expect(standIn.requests[0]?.body.messages).toEqual([
      {
        role: "system",
        content: systemInstructions(task.prompt, {
          declines: ["no_content"],
          language: "material",
          sources: false,
        }),
      },
      { role: "user", content: MATERIAL },
    ]);
  });

  it("answers from the dev stand-in, at no cost, when the endpoint has no key", async () => {
    expect(await asJob(() => extract(doorWith({ keys: {} })))).toEqual({ answer: { summary: [] } });
    expect(await ledger()).toMatchObject([
      { vendor: "dev", host: "in-process", costMicros: 0, priceVersion: null },
    ]);
    expect(standIn.requests).toEqual([]);
  });
});

describe("the material", () => {
  it("is refused a field its task does not send, before any action", async () => {
    const extra = { note: MATERIAL, author: "Ada" } as unknown as { note: string };
    await expect(
      asJob(() =>
        doorWith().structured({
          task,
          caller: { grant: grantTo(organizationId), userId },
          input: { material: extra, language: "material" },
        }),
      ),
    ).rejects.toThrow("The AI task probe.extract sends note; it was handed note, author.");
    expect(await ledger()).toEqual([]);
  });
});

describe("an action that does not answer", () => {
  it("records the reason a model declined, from its task's list", async () => {
    standIn.script({ kind: "answer", content: '{"answer":null,"declined":"no_content"}' });
    expect(await asJob(() => extract())).toEqual({ declined: "no_content" });
    expect(await ledger()).toMatchObject([{ outcome: "declined", declined: "no_content" }]);
  });

  it("fails an answer its schema refuses, with no repair, at the cost spent", async () => {
    standIn.script({
      kind: "answer",
      content: '{"answer":{"summary":[],"invented":true},"declined":null}',
      usage: { prompt: 5, completion: 5 },
    });
    expect(await asJob(() => extract()).catch(failureOf)).toBe("off_schema");
    expect(await ledger()).toMatchObject([
      { outcome: "failed", failure: "off_schema", costMicros: 15 },
    ]);
    expect(standIn.requests).toHaveLength(1);
  });

  it("fails a throttled call with the wait the vendor asked for", async () => {
    standIn.script({ kind: "status", status: 429, headers: { "retry-after": "3" } });
    const error = await asJob(() => extract()).catch((caught: unknown) => caught);
    expect(error instanceof AiFailed && [error.failure, error.retryAfterMs]).toEqual([
      "throttled",
      3_000,
    ]);
    expect(await ledger()).toMatchObject([
      { outcome: "failed", failure: "throttled", costMicros: 0 },
    ]);
    expect(await reservations()).toEqual([]);
  });
});

describe("an AI job", () => {
  const given: string[] = [];
  const job = aiJob({
    name: "ai-probe",
    payload: z.object({ organizationId: rowId() }),
    key: ({ organizationId }) => organizationId,
    failure: { retries: 1, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 60 },
    run: async () => {
      throw new AiFailed("throttled", 60_000);
    },
    onGiveUp: async (_grant, _payload, failure) => {
      given.push(failure);
    },
  });
  beforeEach(() => {
    given.length = 0;
  });

  it("waits out a throttled vendor's Retry-After in its attempt, until the attempt ends", async () => {
    const attempt = new AbortController();
    let failed = false;
    const run = { jobId: crypto.randomUUID(), attempt: 1 };
    const running = runAsJob(
      "ai-probe",
      () => runJobForTest(job, { organizationId }, run),
      attempt.signal,
      run,
    ).catch((error: unknown) => {
      failed = true;
      return failureOf(error);
    });
    // A turn of the event loop: a failure not waited out would have landed.
    await new Promise((resolve) => setImmediate(resolve));
    expect(failed).toBe(false);
    attempt.abort(new DOMException("The attempt expired", "AbortError"));
    expect(await running).toBe("throttled");
    expect(given).toEqual([]);
  });

  it("fails its last attempt at once, the dead-letter queue giving up", async () => {
    const run = { jobId: crypto.randomUUID(), attempt: 2 };
    expect(
      await runAsJob(
        "ai-probe",
        () => runJobForTest(job, { organizationId }, run),
        null,
        run,
      ).catch(failureOf),
    ).toBe("throttled");
    expect(given).toEqual([]);
    // What the worker's dead-letter queue hands it: the stored failure.
    await giveUpForTest(
      job,
      { organizationId },
      { message: "AiFailed: The AI call failed: throttled" },
    );
    await giveUpForTest(job, { organizationId }, { message: "handler execution exceeded 1s" });
    expect(given).toEqual(["throttled", "failed"]);
  });
});

describe("the gate", () => {
  it("refuses, before any call, personal data its line refuses, and a request past its size", async () => {
    const personal = structuredTask(
      { ...task, answer: z.strictObject({ a: z.null() }), personalData: true },
      policyWith(),
    );
    const noPersonal = doorWith({ policy: policyWith({ acceptsPersonalData: false }) });
    const small = doorWith({
      policy: policyWith({ limits: { ...line.limits, maxInputBytes: 10 } }),
    });
    const caller = { grant: grantTo(organizationId), userId };
    const outcomes = [
      await asJob(() =>
        noPersonal.structured({
          task: personal,
          caller,
          input: { material: { note: "x" }, language: "material" },
        }),
      ).catch(failureOf),
      await asJob(() => extract(small)).catch(failureOf),
    ];
    expect(outcomes).toEqual(["personal_data", "too_large"]);
    // A select with no order by returns its rows in none: compared as a set.
    const actions = (await ledger()).map(({ outcome, refusal, costMicros }) => ({
      outcome,
      refusal,
      costMicros,
    }));
    expect(actions).toHaveLength(2);
    expect(actions).toEqual(
      expect.arrayContaining([
        { outcome: "refused", refusal: "personal_data", costMicros: 0 },
        { outcome: "refused", refusal: "too_large", costMicros: 0 },
      ]),
    );
    expect(standIn.requests).toEqual([]);
  });

  it("fails a task its policy holds no line for unavailable, on the ledger, before any call", async () => {
    const lineless = doorWith({ policy: { ...policyWith(), tasks: {} } as DoorDeps["policy"] });
    expect(await asJob(() => extract(lineless)).catch(failureOf)).toBe("unavailable");
    expect(await ledger()).toMatchObject([
      { task: PROBE_TASK, outcome: "failed", failure: "unavailable", costMicros: 0 },
    ]);
    expect(await reservations()).toEqual([]);
    expect(standIn.requests).toEqual([]);
  });

  it("records two calls of one attempt as two actions, each billed and counted", async () => {
    const answer = '{"answer":{"summary":[]},"declined":null}';
    standIn.script(
      { kind: "answer", content: answer, usage: { prompt: 10, completion: 0 } },
      { kind: "answer", content: answer, usage: { prompt: 20, completion: 0 } },
    );
    await asJob(async () => {
      await extract();
      await extract();
    });
    const rows = await ledger();
    expect(rows.map(({ costMicros }) => costMicros).sort()).toEqual([10, 20]);
    expect(new Set(rows.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(2);
    expect(new Set(rows.map(({ traceId }) => traceId)).size).toBe(1);
    expect(await committedThisMonth(grantTo(organizationId))).toBe(30);
  });

  it("holds an organization to the policy's default until its own limit is written", async () => {
    const answer = '{"answer":{"summary":[]},"declined":null}';
    standIn.script({ kind: "answer", content: answer }, { kind: "answer", content: answer });
    await asJob(() => extract());
    // The default lowered after the first call applies to the next.
    const none = doorWith({ policy: policyWith({}, 0) });
    expect(await asJob(() => extract(none)).catch(failureOf)).toBe("over_budget");
    await db.update(aiBudgets).set({ monthlyLimitMicros: 1_000_000 });
    expect(await asJob(() => extract(none))).toEqual({ answer: { summary: [] } });
  });

  it("refuses a call inside a transaction, or outside a job, writing nothing", async () => {
    const inside = await asJob(() => withTransaction(() => extract())).catch(
      (error: Error) => error.message,
    );
    expect(inside).toContain("The AI task probe.extract inside an open transaction");
    expect(await extract().catch((error: Error) => error.message)).toContain("outside a job");
    expect(await ledger()).toEqual([]);
  });
});

describe("a reservation never settled", () => {
  it("counts until the cleanup records it, at the cost reserved, in the month it ran", async () => {
    await insertReservation(
      grantTo(organizationId),
      {
        actorUserId: userId,
        job: "ai-probe",
        task: PROBE_TASK,
        capability: "structured",
        vendor: "openai-compatible",
        host: "127.0.0.1",
        modelAsked: MODEL,
        policyVersion: 1,
        promptVersion: 3,
        unit: "tokens",
        currency: "USD",
        priceVersion: "stand-in/1",
        inMicrosPerMillion: 1_000_000,
        outMicrosPerMillion: 1_000_000,
        traceId: "abandoned-run",
        idempotencyKey: `${PROBE_TASK}:abandoned-run:1`,
        amountMicros: 2_500,
      },
      -1,
    );
    // Expired, it still holds 2 500 of a 3 000 budget: its call may have been billed.
    // Dated at the month's start, which the cleanup's own now() cannot match.
    await db.update(aiReservations).set({ createdAt: sql`date_trunc('month', now(), 'UTC')` });
    const [reserved] = await reservations();
    const door = doorWith({ policy: policyWith({}, 3_000) });
    expect(await asJob(() => extract(door)).catch(failureOf)).toBe("over_budget");

    const [task] = aiMaintenance();
    expect(await task?.run()).toBe(1);
    expect(await reservations()).toEqual([]);
    const abandoned = (await ledger()).find(({ traceId }) => traceId === "abandoned-run");
    expect(abandoned).toMatchObject({ outcome: "failed", failure: "timeout", costMicros: 2_500 });
    // Compared by its instant: Bun's toMatchObject takes any Date for any other.
    expect(abandoned?.createdAt.getTime()).toBe(reserved?.createdAt.getTime());
    // On the ledger now, it counts the same.
    expect(await asJob(() => extract(door)).catch(failureOf)).toBe("over_budget");
    expect(await task?.run()).toBe(0);
    expect(standIn.requests).toEqual([]);
  });
});

describe("the ledger", () => {
  it("refuses a row its outcome contradicts", async () => {
    const refusedAtACost = await db
      .execute(sql`insert into ai_actions (organization_id, task, capability, policy_version,
        prompt_version, unit, currency, idempotency_key, outcome, refusal, cost_micros, price_version)
        values (${organizationId}, ${PROBE_TASK}, 'structured', 1, 1, 'tokens', 'USD', 'k1',
        'refused', 'over_budget', 10, 'p')`)
      .then(
        () => "inserted",
        // postgres.js names it `constraint_name`.
        (error: { cause?: { constraint_name?: string } }) =>
          error.cause?.constraint_name ?? "refused",
      );
    expect(refusedAtACost).toBe("ai_actions_outcome_columns");
  });

  it("sums an organization's spend by month", async () => {
    standIn.script(
      {
        kind: "answer",
        content: '{"answer":{"summary":[]},"declined":null}',
        usage: { prompt: 10, completion: 0 },
      },
      {
        kind: "answer",
        content: '{"answer":{"summary":[]},"declined":null}',
        usage: { prompt: 20, completion: 0 },
      },
    );
    await asJob(() => extract());
    await asJob(() => extract());
    // The month by the database's clock, which wrote the rows.
    const [{ month }] = rawRows<{ month: string }>(
      await db.execute(sql`select to_char(now() at time zone 'UTC', 'YYYY-MM') as month`),
    ) as [{ month: string }];
    expect(await aiMonthlyTotals(grantTo(organizationId))).toEqual([
      { month, currency: "USD", costMicros: 30, actions: 2 },
    ]);
  });
});

describe("two calls at once against one budget", () => {
  it("let one through, the budget's lock holding the second until the first reserved", async () => {
    // Each reserves about 2 050, so one fits 3 000 and two do not.
    const door = doorWith({ policy: policyWith({}, 3_000) });
    standIn.script({ kind: "hang" }, { kind: "hang" });
    const attempt = new AbortController();
    const decided = async () =>
      (await reservations()).length +
      (await ledger()).filter(({ refusal }) => refusal === "over_budget").length;

    // Both calls wait on the uncommitted budget row, then race where only its lock orders them.
    const raced = whileLocked(
      (tx) => tx`insert into ai_budgets (organization_id) values (${organizationId})`,
      () => [
        asJob(() => extract(door), attempt.signal).catch(failureOf),
        asJob(() => extract(door), attempt.signal).catch(failureOf),
      ],
      { waiters: 2 },
    );
    raced.catch(() => undefined);
    await until("both calls to reserve or be refused", async () => (await decided()) >= 2);
    expect((await reservations()).length).toBe(1);
    expect((await ledger()).map(({ refusal }) => refusal)).toEqual(["over_budget"]);

    attempt.abort(new DOMException("The attempt expired", "AbortError"));
    expect([...(await raced)].sort()).toEqual(["over_budget", "timeout"]);
    expect(standIn.requests).toHaveLength(1);
  });
});

describe("the content of an action", () => {
  it("is kept nowhere: the ledger holds the answer's hash", async () => {
    await asJob(async () => {
      standIn.script({
        kind: "answer",
        content: JSON.stringify({ answer: { summary: ["It moved."] }, declined: null }),
      });
      return doorWith().structured({
        task,
        caller: { grant: grantTo(organizationId), userId },
        input: { material: { note: MATERIAL }, language: "material" },
      });
    });
    expect((await ledger())[0]?.outputHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("the AI module's routes", () => {
  describeIsolation(aiIsolation);
});
