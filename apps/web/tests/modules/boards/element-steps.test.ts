import { describe, expect, it } from "bun:test";
import {
  type ElementStep,
  type PageStep,
  PageSteps,
  type SentStep,
} from "@/modules/boards/components/element-steps";
import { type Entry, History } from "@/modules/boards/engine/history";

/** The board's gestures and the changes made in its screens, undone as one (BRD-61). */

function world() {
  const history = new History("page");
  const steps = new PageSteps(history);
  const done: string[] = [];
  let made = 0;
  const gesture = (name = `geste ${++made}`) =>
    history.record({ id: name, steps: [], removed: [], images: 0 } as unknown as Entry);
  const door = {
    undo: async () => {
      const entry = history.take();
      if (!entry) return;
      done.push(`-${entry.id}`);
      history.recordBack(entry, "redo");
    },
    redo: async () => {
      const entry = history.takeRedo();
      if (!entry) return;
      done.push(`+${entry.id}`);
      // The board records what it did again under another name.
      history.recordBack({ ...entry, id: `${entry.id}'` }, "undo");
    },
  };
  let refused = false;
  let unanswered = false;
  const take = async (step: PageStep) => {
    if (!("path" in step)) {
      done.push(`${step.to}<${step.on}`);
      if (refused) return null;
      return { ...step, on: step.to, are: step.were, to: step.on, were: step.are };
    }
    done.push(`~${step.from}>${step.undo.sha256}`);
    if (refused) return null;
    if (unanswered) return step;
    const from = step.undo.sha256;
    if ("asked" in step) return { ...step, from, undo: { id: null, sha256: step.from } };
    const undo = { ...step.undo, sha256: step.from };
    return { ...step, from, undo, before: step.after, after: step.before };
  };
  /** The version each change was read against. */
  const read: string[] = [];
  const nodes: ElementStep["before"] = [{ at: 1, kind: "title", words: "Un" }];
  /** Made as it is asked for, unless its `answer` is still to come. */
  const change = (
    from: string,
    to: string,
    { path = "accueil.html", moved = false, answer = Promise.resolve(), sent = () => {} } = {},
  ) =>
    steps.write(path, async (record, latest) => {
      const against = latest(from);
      read.push(against);
      sent();
      await answer;
      record({
        screenId: "s",
        path,
        from: against,
        undo: { sha256: to, start: 0, end: 0, text: "", seal: "" },
        before: nodes,
        after: moved ? [] : [{ at: 1, kind: "title", words: "Deux" }],
      });
    });
  /** Things sent from this page to another. */
  const send = (to: string) =>
    steps.write(null, async (record) => {
      const step: SentStep = { on: to, are: [], to: "ici", were: [], base: 1, starts: null };
      record(step);
    });
  return {
    history,
    steps,
    done,
    read,
    gesture,
    change,
    send,
    undo: () => steps.undo(door, take),
    redo: () => steps.redo(door, take),
    refuse: () => {
      refused = true;
    },
    unanswer: (is: boolean) => {
      unanswered = is;
    },
    only: (step: PageStep) => steps.undoOnly(step, take),
  };
}

describe("one undo for the page (BRD-61)", () => {
  it("goes back in the order things were made, and makes them again in turn", async () => {
    const w = world();
    w.gesture("A");
    await w.change("1", "2");
    w.gesture("B");
    await w.change("2", "3");
    await w.change("3", "4");
    for (let i = 0; i < 6; i++) await w.undo();
    expect(w.done).toEqual(["~3>4", "~2>3", "-B", "~1>2", "-A"]);
    expect([w.steps.canUndo, w.steps.canRedo]).toEqual([false, true]);
    w.done.length = 0;
    for (let i = 0; i < 6; i++) await w.redo();
    expect(w.done).toEqual(["+A", "~2>1", "+B", "~3>2", "~4>3"]);
    w.done.length = 0;
    for (let i = 0; i < 5; i++) await w.undo();
    expect(w.done).toEqual(["~3>4", "~2>3", "-B'", "~1>2", "-A'"]);
  });

  it("BRD-72: brings back what was sent to another page in its turn, and sends it again", async () => {
    const w = world();
    w.gesture("A");
    await w.send("là");
    await w.change("1", "2");
    for (let i = 0; i < 3; i++) await w.undo();
    expect(w.done).toEqual(["~1>2", "ici<là", "-A"]);
    w.done.length = 0;
    for (let i = 0; i < 3; i++) await w.redo();
    expect(w.done).toEqual(["+A", "là<ici", "~2>1"]);
  });

  it("BRD-72: what can no longer be brought back stays, and takes no other step with it", async () => {
    const w = world();
    await w.change("1", "2");
    await w.send("là");
    w.refuse();
    await w.undo();
    expect([w.steps.canUndo, w.steps.canRedo]).toEqual([true, false]);
    await w.undo();
    expect(w.done).toEqual(["ici<là", "~1>2"]);
  });

  it("keeps the order of presses faster than their answers", async () => {
    const w = world();
    w.gesture("A");
    await w.change("1", "2");
    await Promise.all([w.undo(), w.undo(), w.redo()]);
    expect(w.done).toEqual(["~1>2", "-A", "+A"]);
  });

  it("takes back the change still being written when ⌘Z was pressed", async () => {
    const w = world();
    await w.change("1", "2");
    const { promise: answer, resolve } = Promise.withResolvers<void>();
    void w.change("2", "3", { answer });
    const undone = w.undo();
    resolve();
    await undone;
    expect(w.done).toEqual(["~2>3"]);
  });

  it("takes back a gesture made while a change was being written before that change", async () => {
    const w = world();
    w.gesture("A");
    const { promise: answer, resolve } = Promise.withResolvers<void>();
    const written = w.change("1", "2", { answer });
    w.gesture("B");
    resolve();
    await written;
    for (let i = 0; i < 3; i++) await w.undo();
    expect(w.done).toEqual(["-B", "~1>2", "-A"]);
  });

  it("takes back the change ⌘Z was pressed on, never a gesture made since", async () => {
    const w = world();
    w.gesture("A");
    const { promise: answer, resolve } = Promise.withResolvers<void>();
    void w.change("1", "2", { answer });
    const undone = w.undo();
    w.gesture("B");
    resolve();
    await undone;
    expect(w.done).toEqual(["~1>2"]);
    // With no change on its way, a gesture made before its turn cancels it, as on the board alone.
    const slow = w.undo();
    const late = w.undo();
    w.gesture("C");
    await Promise.all([slow, late]);
    expect(w.done).toEqual(["~1>2"]);
  });

  it("keeps a change after what was left once the gesture before it was undone", async () => {
    const w = world();
    w.gesture("A");
    w.gesture("B");
    void w.undo();
    const { promise: answer, resolve } = Promise.withResolvers<void>();
    const { promise: left, resolve: sent } = Promise.withResolvers<void>();
    const written = w.change("1", "2", { answer, sent });
    await left;
    w.gesture("D");
    resolve();
    await written;
    for (let i = 0; i < 3; i++) await w.undo();
    expect(w.done).toEqual(["-B", "-D", "~1>2", "-A"]);
  });

  it("takes back first a change asked for while the gesture before it was being undone", async () => {
    const w = world();
    w.gesture("A");
    w.gesture("B");
    void w.undo();
    await w.change("1", "2");
    await w.undo();
    expect(w.done).toEqual(["-B", "~1>2"]);
  });

  it("forgets what was taken back once something else is done", async () => {
    const w = world();
    await w.change("1", "2");
    await w.undo();
    expect(w.steps.canRedo).toBe(true);
    w.gesture("A");
    expect(w.steps.canRedo).toBe(false);
  });

  it("lets go of a file someone else wrote, and of that one alone", async () => {
    const w = world();
    await w.change("a", "b", { path: "autre.html" });
    await w.change("1", "2");
    await w.change("2", "3");
    w.refuse();
    await w.undo();
    expect(w.done).toEqual(["~2>3"]);
    await w.undo();
    expect(w.done).toEqual(["~2>3", "~a>b"]);
    expect(w.steps.canUndo).toBe(false);
  });

  it("keeps one whose taking back failed, to be asked again, and all that came before", async () => {
    const w = world();
    await w.change("1", "2");
    await w.change("2", "3");
    await w.change("3", "4");
    await w.undo();
    w.unanswer(true);
    await w.undo();
    await w.redo();
    w.unanswer(false);
    await w.redo();
    for (let i = 0; i < 3; i++) await w.undo();
    expect(w.done).toEqual(["~3>4", "~2>3", "~4>3", "~4>3", "~3>4", "~2>3", "~1>2"]);
  });

  it("reads a change against what those before it in the queue left, undone ones included", async () => {
    const w = world();
    void w.change("1", "2");
    await w.change("1", "3");
    expect(w.read).toEqual(["1", "2"]);
    void w.undo();
    await w.change("3", "4");
    expect(w.read.at(-1)).toBe("2");
    void w.change("4", "5", { moved: true });
    await w.change("4", "6");
    expect(w.read.at(-1)).toBe("4");
  });

  it("reads one asked for since against the version it names, put back or another screen's twin", async () => {
    const w = world();
    await w.change("1", "2");
    await w.change("1", "3");
    await w.change("1", "4", { path: "jumelle.html" });
    expect(w.read).toEqual(["1", "1", "1"]);
  });

  it("knows the versions between which it moved no place, taken back included", async () => {
    const w = world();
    await w.change("1", "2");
    await w.change("2", "3");
    await w.undo();
    expect(w.steps.isAlike("1", "3")).toBe(true);
    await w.change("2", "4", { moved: true });
    expect(w.steps.isAlike("2", "4")).toBe(false);
  });
});
