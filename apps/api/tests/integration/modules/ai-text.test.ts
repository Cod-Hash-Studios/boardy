import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { aiText } from "@app/types";
import { type AttemptOf, runAsJob } from "../../../src/common/job-context";
import { aiActions, aiReservations } from "../../../src/db/schema";
import { AiFailed, createAiDoor, streamedRequest, textTask } from "../../../src/modules/ai";
import { onStandIn, PROBE_LINE, PROBE_TASK, probePolicy, standInDeps } from "../../helpers/ai";
import { startAiStandIn } from "../../helpers/ai-stand-in";
import { db, resetDb } from "../../helpers/db";
import { grantTo, insertTestOrganization, insertTestUser } from "../../helpers/factories";

/** On no module's task, so removing the example module keeps the proof. */
const standIn = startAiStandIn();
afterAll(() => standIn.stop());

const policy = probePolicy(onStandIn(standIn, { ...PROBE_LINE, capability: "text" }));
const door = createAiDoor(standInDeps(standIn, policy));
const task = textTask(
  {
    name: PROBE_TASK,
    prompt: { task: PROBE_TASK, version: 1, instructions: "Write a note's body from its title." },
    personalData: false,
    sends: ["title"],
  },
  policy,
);

let caller = { grant: grantTo(""), userId: "" };
let jobs = 0;

beforeEach(async () => {
  await resetDb();
  standIn.reset();
  const user = await insertTestUser();
  caller = { grant: grantTo((await insertTestOrganization(user.id)).id), userId: user.id };
});

const input = { material: { title: "Offsite in Lyon" }, language: "material" as const };
const ledger = () => db.select().from(aiActions);

describe("a text task", () => {
  it("answers the model's prose, branded as its, as one answered action", async () => {
    standIn.script({ kind: "answer", content: "The offsite moves to Lyon." });
    const run: AttemptOf = { jobId: crypto.randomUUID(), attempt: ++jobs };
    const { answer } = await runAsJob(
      "ai-probe",
      () => door.text({ task, caller, input }),
      null,
      run,
    );
    expect(answer).toBe(aiText("The offsite moves to Lyon."));
    expect(await ledger()).toMatchObject([
      { task: PROBE_TASK, capability: "text", outcome: "answered" },
    ]);
  });
});

describe("a streamed text task", () => {
  it("hands on each part as the model writes it, the whole its answer, one answered action", async () => {
    standIn.script({ kind: "answer", content: "The offsite moves to Lyon." });
    const parts: string[] = [];
    const { answer } = await door.stream({
      task,
      caller,
      input,
      request: streamedRequest("probe-request", new AbortController().signal),
      onPart: (part) => parts.push(part),
    });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join("")).toBe(answer);
    expect(answer).toBe(aiText("The offsite moves to Lyon."));
    expect(standIn.requests[0]?.body.stream).toBe(true);
    expect(await ledger()).toMatchObject([{ capability: "text", outcome: "answered" }]);
    expect(await db.select().from(aiReservations)).toEqual([]);
  });

  it("stopped by its caller, aborts the vendor's call and settles it failed, the parts sent kept", async () => {
    standIn.script({ kind: "stall", parts: ["The offsite ", "moves "] });
    const stop = new AbortController();
    const parts: string[] = [];
    const ended = door
      .stream({
        task,
        caller,
        input,
        request: streamedRequest("probe-request", stop.signal),
        onPart: (part) => {
          parts.push(part);
          if (parts.length === 2) stop.abort();
        },
      })
      .then(
        () => "answered",
        (error: unknown) => (error instanceof AiFailed ? error.failure : error),
      );
    expect(await ended).toBe("failed");
    expect(parts).toEqual(["The offsite ", "moves "]);
    expect(await ledger()).toMatchObject([{ outcome: "failed", failure: "failed" }]);
    expect(await db.select().from(aiReservations)).toEqual([]);
  });
});
