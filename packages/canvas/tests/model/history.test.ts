import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { History } from "../../src/model/history";
import { RecordStore } from "../../src/model/record-store";
import { act, held, IDS, play, type Shape } from "./records";

const box = (id: string, x = 0, y = 0): Shape => ({ id, typeName: "shape", x, y });
const start = IDS.map((id) => box(id));

function setUp(records: readonly Shape[] = []) {
  const store = new RecordStore<Shape>();
  store.transact(() => store.put(records), "remote");
  return { store, history: new History(store) };
}

function undoAll(history: History<Shape>): void {
  while (history.canUndo) history.undo();
}

function redoAll(history: History<Shape>): void {
  while (history.canRedo) history.redo();
}

const step = fc.record({
  acts: fc.array(act, { maxLength: 4 }),
  mark: fc.boolean(),
  theirs: fc.boolean(),
});

describe("the history", () => {
  test("alone, undoing all gives the start back, and redoing all the end", () => {
    fc.assert(
      fc.property(fc.array(step), (steps) => {
        const { store, history } = setUp(start);
        const before = held(store);
        for (const { acts, mark } of steps) {
          if (mark) history.mark();
          play(store, acts);
        }
        const after = held(store);
        undoAll(history);
        expect(held(store)).toEqual(before);
        redoAll(history);
        expect(held(store)).toEqual(after);
      }),
    );
  });

  test("beside someone else, each field goes back to what they last made it", () => {
    const edit = fc.record({
      id: fc.constantFrom(...IDS),
      field: fc.constantFrom("x" as const, "y" as const),
      value: fc.integer({ min: 0, max: 3 }),
      theirs: fc.boolean(),
      next: fc.constantFrom("nothing", "mark", "undo", "redo"),
    });
    fc.assert(
      fc.property(fc.array(edit, { maxLength: 40 }), (edits) => {
        const { store, history } = setUp(start);
        const theirs = held(store);
        for (const { id, field, value, theirs: isTheirs, next } of edits) {
          const before = store.get(id) as Shape;
          const after = { ...before, [field]: value };
          store.transact(() => store.put([after]), isTheirs ? "remote" : "local");
          if (isTheirs && before[field] !== value) {
            theirs[id] = { ...(theirs[id] as Shape), [field]: value };
          }
          if (next === "mark") history.mark();
          if (next === "undo") history.undo();
          if (next === "redo") history.redo();
        }
        undoAll(history);
        expect(held(store)).toEqual(theirs);
      }),
    );
  });

  test("whatever both add and remove, an undo is taken back whole by its redo", () => {
    fc.assert(
      fc.property(fc.array(step), (steps) => {
        const { store, history } = setUp(start);
        for (const { acts, mark, theirs } of steps) {
          if (mark) history.mark();
          play(store, acts, theirs ? "remote" : "local");
          if (!history.canUndo) continue;
          const before = held(store);
          history.undo();
          expect(held(store)).not.toEqual(before);
          history.redo();
          expect(held(store)).toEqual(before);
        }
      }),
    );
  });

  test("what someone else changes between two of this person's changes is what comes back", () => {
    const { store, history } = setUp([box("a", 1)]);
    store.transact(() => store.put([box("a", 2)]));
    store.transact(() => store.put([box("a", 9)]), "remote");
    store.transact(() => store.put([box("a", 5)]));
    history.undo();
    expect(store.get("a")?.x).toBe(9);
    expect(history.canUndo).toBe(false);
  });

  test("a record this person made goes with what others changed in it, and comes back with it", () => {
    const { store, history } = setUp();
    store.transact(() => store.put([box("a", 1)]));
    store.transact(() => store.put([box("a", 1, 7)]), "remote");
    history.undo();
    expect(store.get("a")).toBeUndefined();
    history.redo();
    expect(store.get("a")).toEqual(box("a", 1, 7));
  });

  test("a new change forgets what was undone, a change of someone else's does not", () => {
    const { store, history } = setUp([box("a"), box("b")]);
    store.transact(() => store.put([box("a", 1)]));
    history.undo();
    store.transact(() => store.put([box("b", 1)]), "remote");
    expect(history.canRedo).toBe(true);
    store.transact(() => store.put([box("b", 2)]));
    expect(history.canRedo).toBe(false);
  });

  test("a gesture cancelled leaves no trace: all is undone and redone as without it", () => {
    fc.assert(
      fc.property(fc.array(step), fc.array(fc.array(act)), fc.nat(3), (steps, gesture, undos) => {
        const [without, cancelled] = [setUp(start), setUp(start)];
        for (const { store, history } of [without, cancelled]) {
          for (const { acts, mark } of steps) {
            if (mark) history.mark();
            play(store, acts);
          }
          for (let n = 0; n < undos; n++) history.undo();
          history.mark();
        }
        for (const acts of gesture) play(cancelled.store, acts);
        cancelled.history.cancel();
        for (const move of [() => {}, redoAll, undoAll]) {
          move(without.history);
          move(cancelled.history);
          expect(held(cancelled.store)).toEqual(held(without.store));
        }
      }),
    );
  });

  test("a gesture cancelled keeps what someone else changed meanwhile", () => {
    const { store, history } = setUp([box("a"), box("b")]);
    store.transact(() => store.put([box("b", 3)]));
    history.undo();
    history.mark();
    store.transact(() => store.put([box("a", 5, 5)]));
    store.transact(() => store.put([box("a", 5, 9)]), "remote");
    history.cancel();
    expect(store.get("a")).toEqual(box("a", 0, 9));
    history.redo();
    expect(store.get("b")?.x).toBe(3);
    history.cancel();
    expect(store.get("b")?.x).toBe(3);
  });

  test("it holds a hundred gestures", () => {
    const { store, history } = setUp([box("a")]);
    for (let x = 1; x <= 120; x++) {
      history.mark();
      store.transact(() => store.put([box("a", x)]));
    }
    undoAll(history);
    expect(store.get("a")?.x).toBe(20);
  });

  test("it refuses to move inside a transaction, and records nothing once closed", () => {
    const { store, history } = setUp([box("a")]);
    expect(() => store.transact(() => history.undo())).toThrow("between transactions");
    history.close();
    store.transact(() => store.put([box("a", 1)]));
    expect(history.canUndo).toBe(false);
  });
});
