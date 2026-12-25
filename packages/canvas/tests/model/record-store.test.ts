import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import type { Diff } from "../../src/model/diff";
import { RecordStore, type Source } from "../../src/model/record-store";
import { act, held, play, type Shape } from "./records";

const box = (id: string, x = 0): Shape => ({ id, typeName: "shape", x, y: 0 });

/** A copy of a store, kept by what the store tells alone. */
function follower(store: RecordStore<Shape>) {
  const copy = new Map<string, Shape>();
  store.listen(({ added, updated, removed }) => {
    for (const [id, before] of removed) {
      expect(copy.get(id)).toEqual(before);
      copy.delete(id);
    }
    for (const [id, record] of added) {
      expect(copy.has(id)).toBe(false);
      copy.set(id, record);
    }
    for (const [id, { before, after }] of updated) {
      expect(copy.get(id)).toEqual(before);
      expect(after).not.toEqual(before);
      copy.set(id, after);
    }
  });
  return copy;
}

describe("the store", () => {
  test("what it tells is all that changed, and nothing that did not", () => {
    fc.assert(
      fc.property(fc.array(fc.array(act, { maxLength: 6 })), (transactions) => {
        const store = new RecordStore<Shape>();
        const copy = follower(store);
        for (const acts of transactions) {
          play(store, acts);
          expect(Object.fromEntries(copy)).toEqual(held(store));
        }
      }),
    );
  });

  test("a transaction that throws leaves it as it was, and is never told", () => {
    fc.assert(
      fc.property(fc.array(act), fc.array(act), (first, second) => {
        const store = new RecordStore<Shape>();
        play(store, first);
        const before = held(store);
        let told = 0;
        store.listen(() => told++);
        expect(() =>
          store.transact(() => {
            play(store, second);
            throw new Error("refused");
          }),
        ).toThrow("refused");
        expect(held(store)).toEqual(before);
        expect(told).toBe(0);
      }),
    );
  });

  test("one inside another is undone alone, and told with it", () => {
    const store = new RecordStore<Shape>();
    const told: Diff<Shape>[] = [];
    store.listen((diff) => told.push(diff));
    store.transact(() => {
      store.put([box("a")]);
      try {
        store.transact(() => {
          store.put([box("a", 5), box("b")]);
          throw new Error("refused");
        });
      } catch {
        // The outer transaction goes on without it.
      }
      store.transact(() => store.put([box("c")]));
    });
    expect(told.map(({ added }) => [...added.keys()])).toEqual([["a", "c"]]);
    expect(store.get("a")?.x).toBe(0);
  });

  test("a listener that changes it is told after the change that moved it", () => {
    const store = new RecordStore<Shape>();
    const told: [string, Source][] = [];
    store.listen(({ added }) => {
      if (added.has("a")) store.transact(() => store.put([box("b")]), "remote");
    });
    store.listen(({ added }, source) => told.push([[...added.keys()].join(), source]));
    store.transact(() => store.put([box("a")]));
    expect(told).toEqual([
      ["a", "local"],
      ["b", "remote"],
    ]);
  });

  test("a listener that fails keeps no other from being told, and undoes nothing", () => {
    const store = new RecordStore<Shape>();
    let told = 0;
    store.listen(() => {
      throw new Error("a listener's own");
    });
    store.listen(() => told++);
    expect(() => store.transact(() => store.put([box("a")]))).toThrow("A listener of the board");
    expect(told).toBe(1);
    expect(store.size).toBe(1);
    expect(() => store.transact(() => store.put([box("b")]))).toThrow("A listener of the board");
    expect(told).toBe(2);
  });

  test("it refuses a change outside a transaction, of another source, or of a record's type", () => {
    const store = new RecordStore<{ id: string; typeName: string }>();
    expect(() => store.put([box("a")])).toThrow("inside transact()");
    store.transact(() => store.put([box("a")]));
    expect(() => store.transact(() => store.transact(() => store.remove(["a"]), "remote"))).toThrow(
      "remote change",
    );
    expect(() => store.transact(() => store.put([{ id: "a", typeName: "page" }]))).toThrow(
      "is a shape, not a page",
    );
    expect(store.size).toBe(1);
  });
});
