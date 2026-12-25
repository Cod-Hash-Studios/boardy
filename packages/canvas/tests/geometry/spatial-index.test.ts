import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import type { Bounds } from "../../src/geometry/bounds";
import { SpatialIndex } from "../../src/geometry/spatial-index";

/** Whole numbers in a small space, so that boxes often touch by a side or have no thickness. */
const box: fc.Arbitrary<Bounds> = fc.record({
  x: fc.integer({ min: -50, max: 50 }),
  y: fc.integer({ min: -50, max: 50 }),
  w: fc.integer({ min: 0, max: 30 }),
  h: fc.integer({ min: 0, max: 30 }),
});
const id = fc.integer({ min: 0, max: 60 }).map((n) => `object-${n}`);

function meet(a: Bounds, b: Bounds): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

describe("the index", () => {
  test("finds what looking at every object finds, whatever was added, moved and removed", () => {
    const act = fc.oneof(
      fc.record({ put: fc.array(fc.tuple(id, box), { maxLength: 40 }) }),
      fc.record({ remove: fc.array(id, { maxLength: 10 }) }),
    );
    fc.assert(
      fc.property(
        fc.array(act, { maxLength: 15 }),
        fc.array(box, { minLength: 1 }),
        (acts, asked) => {
          const index = new SpatialIndex();
          const every = new Map<string, Bounds>();
          for (const one of acts) {
            if ("put" in one) {
              index.put(one.put);
              for (const [at, where] of one.put) every.set(at, where);
            } else {
              index.remove(one.remove);
              for (const at of one.remove) every.delete(at);
            }
          }
          expect(index.size).toBe(every.size);
          for (const seen of asked) {
            const naive = [...every].filter(([, where]) => meet(where, seen)).map(([at]) => at);
            expect(index.search(seen).sort()).toEqual(naive.sort());
          }
        },
      ),
    );
  });

  test("refuses a box that is no number, and keeps what it held", () => {
    const index = new SpatialIndex();
    index.put([["a", { x: 0, y: 0, w: 1, h: 1 }]]);
    const broken = { x: Number.NaN, y: 0, w: 1, h: 1 };
    expect(() =>
      index.put([
        ["b", { x: 0, y: 0, w: 1, h: 1 }],
        ["a", broken],
      ]),
    ).toThrow("Object a");
    expect(index.search({ x: 0, y: 0, w: 1, h: 1 })).toEqual(["a"]);
  });
});
