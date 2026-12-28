import { describe, expect, it } from "bun:test";
import { type LocalRun, localRunSchema } from "@app/types/modules/agents/local";
import { type Held, type Kept, Runs, type Start } from "../src/runs";

const input = {
  agent: "claude-code" as const,
  organizationId: "org-1",
  boardId: "0b0e8c1e-6d0a-4a57-9f0f-3a3b6f1f0c11",
  words: "Draw",
  links: [],
};

function runs() {
  const told: LocalRun[] = [];
  const held: Held[] = [];
  const start: Start = async (one) => {
    held.push(one);
    return null;
  };
  return { all: new Runs((run) => told.push(run)), told, held, start };
}

describe("a board's conversation", () => {
  it("goes on with the same agent, in its session", async () => {
    const { all, held, start, told } = runs();
    expect(await all.run(input, start)).toEqual({ ok: true });
    held[0]?.step({ kind: "session", id: "s-1" });
    held[0]?.step({ kind: "said", text: "There." });
    held[0]?.step({ kind: "ended", fault: null });
    await all.run({ ...input, words: "Warmer" }, start);
    expect(held.map(({ session }) => session)).toEqual([null, "s-1"]);
    expect(all.of(input.boardId)?.moments).toEqual([
      { kind: "asked", words: "Draw" },
      { kind: "said", text: "There." },
      { kind: "ended", fault: null },
      { kind: "asked", words: "Warmer" },
    ]);
    expect(told.at(-1)).toEqual(all.of(input.boardId) as LocalRun);
  });

  it("STA-27: reads a brief as questions, and tells how to draw once it draws", async () => {
    const { all, held, start } = runs();
    await all.run({ ...input, brief: true }, start);
    held[0]?.step({ kind: "session", id: "s-1" });
    held[0]?.step({ kind: "said", text: "Looking at your site." });
    held[0]?.step({
      kind: "said",
      text: 'Here:\n```json\n{"understood":"A calmer shop.","questions":[{"ask":"Who for?","answers":["Us","Us","Them"]}]}\n```',
    });
    held[0]?.step({ kind: "ended", fault: null });
    expect(all.of(input.boardId)?.moments.slice(1)).toEqual([
      { kind: "said", text: "Looking at your site." },
      {
        kind: "wondered",
        understood: "A calmer shop.",
        questions: [{ ask: "Who for?", answers: ["Us", "Them"] }],
      },
      { kind: "ended", fault: null },
    ]);
    await all.run(input, start);
    held[1]?.step({ kind: "said", text: '{"understood":"Drawn."}' });
    held[1]?.step({ kind: "ended", fault: null });
    await all.run(input, start);
    // The same conversation, whose agent was only told to ask until the second time.
    expect(held.map(({ session, told }) => [session, told])).toEqual([
      [null, false],
      ["s-1", false],
      ["s-1", true],
    ]);
    // Words of a drawing are words, whatever they look like.
    expect(all.of(input.boardId)?.moments).toContainEqual({
      kind: "said",
      text: '{"understood":"Drawn."}',
    });
  });

  it("begins again with another agent, or in another organization", async () => {
    for (const other of [{ agent: "codex" as const }, { organizationId: "org-2" }]) {
      const { all, held, start } = runs();
      await all.run(input, start);
      held[0]?.step({ kind: "session", id: "s-1" });
      held[0]?.step({ kind: "ended", fault: null });
      await all.run({ ...input, ...other }, start);
      expect(held[1]?.session).toBeNull();
      expect(all.of(input.boardId)?.moments).toHaveLength(1);
    }
  });

  it("takes one drawing at a time, from the moment it is asked", async () => {
    const { all, held, start } = runs();
    const first = all.run(input, start);
    expect(await all.run(input, start)).toEqual({ ok: false, fault: "busy" });
    await first;
    expect(await all.run(input, start)).toEqual({ ok: false, fault: "busy" });
    held[0]?.step({ kind: "ended", fault: null });
    expect(await all.run(input, start)).toEqual({ ok: true });
  });

  it("keeps what it held when a start is refused, and may be asked again", async () => {
    const { all, held, start } = runs();
    await all.run(input, start);
    held[0]?.step({ kind: "ended", fault: null });
    const before = all.of(input.boardId);
    expect(await all.run(input, async () => "refused")).toEqual({ ok: false, fault: "refused" });
    expect(all.of(input.boardId)).toEqual(before);
    expect(await all.run(input, start)).toEqual({ ok: true });
  });

  it("drops a session that failed for a reason unknown", async () => {
    const { all, held, start } = runs();
    await all.run(input, start);
    held[0]?.step({ kind: "session", id: "s-1" });
    held[0]?.step({ kind: "ended", fault: "unknown" });
    await all.run(input, start);
    expect(held[1]?.session).toBeNull();
  });
});

describe("a run stopped", () => {
  it("ends once, and hears nothing more", async () => {
    const { all, held, start } = runs();
    await all.run(input, start);
    all.stop(input.boardId);
    expect(held[0]?.signal.aborted).toBe(true);
    held[0]?.step({ kind: "said", text: "Late" });
    held[0]?.step({ kind: "ended", fault: "unknown" });
    expect(all.of(input.boardId)).toMatchObject({
      running: false,
      moments: [{ kind: "asked" }, { kind: "ended", fault: "stopped" }],
    });
  });

  it("is stopped at once when it strays from its tools", async () => {
    const { all, held, start } = runs();
    await all.run(input, start);
    held[0]?.step({ kind: "strayed" });
    expect(held[0]?.signal.aborted).toBe(true);
    expect(all.of(input.boardId)?.moments.at(-1)).toEqual({ kind: "ended", fault: "unknown" });
  });

  it("before it started, starts nothing", async () => {
    const { all, told } = runs();
    const { promise, resolve } = Promise.withResolvers<null>();
    const asked = all.run(input, () => promise);
    all.stop(input.boardId);
    resolve(null);
    expect(await asked).toEqual({ ok: false, fault: "refused" });
    expect(all.of(input.boardId)).toBeNull();
    expect(told).toEqual([]);
  });

  it("with everything forgotten, tells no page of the person before", async () => {
    const { all, held, start, told } = runs();
    await all.run(input, start);
    const heard = told.length;
    all.forget();
    expect(held[0]?.signal.aborted).toBe(true);
    expect(all.of(input.boardId)).toBeNull();
    expect(told).toHaveLength(heard);
  });
});

it("what a page asks is read whole, or refused", () => {
  expect(localRunSchema.safeParse(input).success).toBe(true);
  for (const wrong of [
    { boardId: "../x" },
    { agent: "bash" },
    { words: "" },
    { links: ["http://example.com"] },
    { links: ["file:///etc/passwd"] },
    { command: "ls" },
  ])
    expect(localRunSchema.safeParse({ ...input, ...wrong }).success).toBe(false);
});

describe("a run that waits for its place", () => {
  it("says so until it begins, and stops where it stands", async () => {
    const { all, held, start } = runs();
    await all.run(input, start);
    held[0]?.step({ kind: "queued", waits: true });
    expect(all.of(input.boardId)).toMatchObject({ running: true, waiting: true });
    held[0]?.step({ kind: "queued", waits: false });
    expect(all.of(input.boardId)?.waiting).toBeUndefined();
    held[0]?.step({ kind: "queued", waits: true });
    all.stop(input.boardId);
    expect(all.of(input.boardId)?.waiting).toBeUndefined();
    expect(all.of(input.boardId)?.moments.at(-1)).toEqual({ kind: "ended", fault: "stopped" });
    expect(all.underWay).toBe(0);
  });

  it("is put away as a turn begins and ends, and gone on with from there", async () => {
    const kept: Kept[] = [];
    const { start, held } = runs();
    const before = new Runs(
      () => {},
      (one) => kept.push(one),
    );
    await before.run(input, start);
    held[0]?.step({ kind: "session", id: "s-1" });
    held[0]?.step({ kind: "ended", fault: null });
    expect(kept.map(({ run, session }) => [run.running, session])).toEqual([
      [true, null],
      [false, "s-1"],
    ]);

    const after = new Runs(() => {});
    after.restore(kept[1] as Kept);
    expect(after.of(input.boardId)?.moments).toHaveLength(2);
    await after.run({ ...input, words: "Warmer" }, start);
    expect(held.at(-1)).toMatchObject({ session: "s-1", told: true });
    expect(after.of(input.boardId)?.moments.map(({ kind }) => kind)).toEqual([
      "asked",
      "ended",
      "asked",
    ]);
  });

  it("cut in the middle of a turn, says that it did not finish", async () => {
    const kept: Kept[] = [];
    const { start } = runs();
    await new Runs(
      () => {},
      (one) => kept.push(one),
    ).run(input, start);
    const after = new Runs(() => {});
    after.restore(kept[0] as Kept);
    expect(after.of(input.boardId)).toMatchObject({
      running: false,
      moments: [{ kind: "asked" }, { kind: "ended", fault: "unknown" }],
    });
  });

  it("forgotten, is put away no more", async () => {
    const kept: Kept[] = [];
    const all = new Runs(
      () => {},
      (one) => kept.push(one),
    );
    await all.run(input, runs().start);
    all.forget();
    expect(kept).toHaveLength(1);
  });
});
