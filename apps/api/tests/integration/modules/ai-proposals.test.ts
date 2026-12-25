import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { aiText } from "@app/types";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { type AttemptOf, runAsJob } from "../../../src/common/job-context";
import { aiProposals, auditLog } from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import {
  aiAcceptance,
  createAiDoor,
  decideProposal,
  getProposal,
  listProposals,
  type ProposalDecision,
  proposalTask,
  requestProposal,
} from "../../../src/modules/ai";
import type { Caller } from "../../../src/modules/auth";
import { onStandIn, PROBE_SUBJECT, PROBE_TASK, probePolicy, standInDeps } from "../../helpers/ai";
import { startAiStandIn } from "../../helpers/ai-stand-in";
import { db, resetDb } from "../../helpers/db";
import { insertTestOrganization, insertTestUser, testCaller } from "../../helpers/factories";

/** On a subject of the tests' own, so removing the example module keeps the proof. */
const standIn = startAiStandIn();
afterAll(() => standIn.stop());

const policy = probePolicy(onStandIn(standIn));
const door = createAiDoor(standInDeps(standIn, policy));

const task = proposalTask(
  {
    name: PROBE_TASK,
    prompt: { task: PROBE_TASK, version: 2, instructions: "Propose a summary and a status." },
    personalData: false,
    sends: ["note"],
    declines: ["no_content"],
    subject: PROBE_SUBJECT,
    fields: {
      summary: { answer: z.array(z.string().max(80)).max(3), sensitive: false },
      status: { answer: z.enum(["draft", "published"]), sensitive: true },
    },
  },
  policy,
);

const MATERIAL = { note: "The offsite moves to Lyon. Publish it on Monday." };
let caller: Caller;
const subjectId = crypto.randomUUID();
let jobs = 0;
/** A list the API names, which a page's cursor is bound to: any of its reads would do. */
const LIST = "GET /api/v1/audit";

beforeEach(async () => {
  await resetDb();
  standIn.reset();
  const user = await insertTestUser();
  caller = testCaller(user, (await insertTestOrganization(user.id)).id);
});

/** `work` as an attempt of the proposal's job, as a module's job runs it. */
function asJob<T>(work: () => Promise<T>): Promise<T> {
  const run: AttemptOf = { jobId: crypto.randomUUID(), attempt: ++jobs };
  return runAsJob("ai-probe", work, null, run);
}

/** A proposal requested, then filled by the model's `answer`. */
async function proposed(answer: object, revision = 1): Promise<string> {
  const { proposal } = await withTransaction((tx) => requestProposal(caller, task, subjectId, tx));
  // The model's envelope: its values, or the reason it declined.
  const content = "declined" in answer ? { answer: null, ...answer } : { answer, declined: null };
  standIn.script({ kind: "answer", content: JSON.stringify(content) });
  await asJob(() =>
    door.propose({
      task,
      caller: { grant: caller.grant, userId: caller.user.id },
      input: { material: MATERIAL, language: "material" },
      proposal: { id: proposal.id, subjectRevision: revision },
    }),
  );
  return proposal.id;
}

const ANSWER = {
  summary: { value: ["The offsite moves to Lyon."], quote: "the offsite moves to lyon" },
  status: { value: "published", quote: "a passage the note does not hold" },
};

/** A decision whose subject is at `revision`, answering the values it was handed. */
const decide = (
  id: string,
  decision: ProposalDecision<typeof task.proposal.fields>,
  revision = 1,
) =>
  decideProposal(caller, task, subjectId, id, decision, {
    guard: async () => ({ revision }),
    apply: async (values) => values,
  });

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => "ran",
    (error: { code?: string }) => error.code,
  );

const actions = async () =>
  (await db.select({ action: auditLog.action }).from(auditLog)).map(({ action }) => action).sort();

describe("a proposal the model fills", () => {
  it("holds each value with the passage it quotes, found by the code, and none for a quote the material lacks", async () => {
    const id = await proposed(ANSWER);
    const proposal = await getProposal(caller.grant, task, subjectId, id);
    expect(proposal.status).toBe("proposed");
    expect(proposal.subjectRevision).toBe(1);
    expect(proposal.values).toEqual([
      {
        field: "summary",
        value: [aiText("The offsite moves to Lyon.")],
        // Found whatever its case, where the material holds it.
        source: { kind: "text", material: "note", start: 0, end: 25 },
        sensitive: false,
      },
      { field: "status", value: aiText("published"), source: null, sensitive: true },
    ]);
  });

  it("is declined with the reason the model gave, holding no value", async () => {
    const id = await proposed({ declined: "no_content" });
    const proposal = await getProposal(caller.grant, task, subjectId, id);
    expect({ status: proposal.status, reason: proposal.reason, values: proposal.values }).toEqual({
      status: "declined",
      reason: "no_content",
      values: [],
    });
  });

  it("is asked for once while one is in flight, and recorded once", async () => {
    const first = await withTransaction((tx) => requestProposal(caller, task, subjectId, tx));
    const again = await withTransaction((tx) => requestProposal(caller, task, subjectId, tx));
    expect({ created: first.created, again: again.created }).toEqual({
      created: true,
      again: false,
    });
    expect(again.proposal.id).toBe(first.proposal.id);
    expect(await actions()).toEqual(["ai_proposal.requested"]);
  });
});

describe("a person's decision", () => {
  it("applies the proposed values but a sensitive one no one named, and records the acceptance", async () => {
    const id = await proposed(ANSWER);
    const { proposal, applied } = await decide(id, { decision: "accept" });
    expect(applied).toEqual({ summary: [aiText("The offsite moves to Lyon.")] });
    expect({ status: proposal.status, applied: proposal.appliedFields }).toEqual({
      status: "accepted",
      applied: ["summary"],
    });
    expect(await actions()).toEqual(["ai_proposal.accepted", "ai_proposal.requested"]);
  });

  it("applies a sensitive value its person names, and an edit, as an edited proposal", async () => {
    const id = await proposed(ANSWER);
    const { proposal, applied } = await decide(id, {
      decision: "accept",
      edits: { summary: ["In Lyon."] },
      confirmed: ["status"],
    });
    expect(applied).toEqual({ summary: ["In Lyon."], status: "published" });
    expect(proposal.status).toBe("edited");
  });

  it("rejects, applying nothing", async () => {
    const id = await proposed(ANSWER);
    const { proposal, applied } = await decide(id, { decision: "reject" });
    expect({ status: proposal.status, applied }).toEqual({ status: "rejected", applied: null });
  });

  it("refuses a proposal decided already, read at another revision, applying nothing, or of another subject", async () => {
    const closed = await proposed(ANSWER);
    await decide(closed, { decision: "reject" });
    expect(await codeOf(decide(closed, { decision: "accept" }))).toBe("AI_PROPOSAL_CLOSED");

    const stale = await proposed(ANSWER);
    expect(await codeOf(decide(stale, { decision: "accept" }, 2))).toBe("AI_PROPOSAL_STALE");
    // Nothing but the sensitive value, unnamed: nothing would be applied.
    const empty = await proposed({ status: ANSWER.status, summary: { value: [], quote: "" } });
    await db
      .update(aiProposals)
      .set({
        values: [{ field: "status", value: aiText("published"), source: null, sensitive: true }],
      })
      .where(eq(aiProposals.id, empty));
    expect(await codeOf(decide(empty, { decision: "accept" }))).toBe("VALIDATION_ERROR");

    expect(
      await codeOf(
        decideProposal(
          caller,
          task,
          crypto.randomUUID(),
          stale,
          { decision: "reject" },
          {
            guard: async () => ({ revision: 1 }),
            apply: async () => null,
          },
        ),
      ),
    ).toBe("AI_PROPOSAL_NOT_FOUND");
  });
});

describe("a subject's proposals", () => {
  it("are listed newest first, a page at a time, and counted by how they fared", async () => {
    const older = await proposed(ANSWER);
    await decide(older, { decision: "accept" });
    const newer = await proposed(ANSWER);

    const first = await listProposals(caller.grant, task, subjectId, LIST, {
      limit: 1,
    });
    expect(first.items.map(({ id }) => id)).toEqual([newer]);
    const next = await listProposals(caller.grant, task, subjectId, LIST, {
      cursor: first.nextCursor ?? undefined,
      limit: 1,
    });
    expect(next.items.map(({ id }) => id)).toEqual([older]);

    expect((await aiAcceptance(caller.grant)).tasks).toEqual([
      {
        task: PROBE_TASK,
        promptVersion: 2,
        open: 1,
        accepted: 1,
        edited: 0,
        rejected: 0,
        acceptanceRate: 1,
      },
    ]);
  });
});
