import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { elbow, type Stop } from "../../src/arrows/elbow";
import { SIDES, type Side } from "../../src/arrows/target";
import type { Bounds, Point } from "../../src/geometry/bounds";
import { overlaps } from "../../src/geometry/bounds";

const about = (box: Bounds, sides: readonly Side[] = SIDES): Stop => ({
  box,
  exits: sides.map((side) => ({ at: sideAt(box, side), side, cost: 0 })),
});
const sideAt = ({ x, y, w, h }: Bounds, side: Side): Point =>
  [
    { x: x + w, y: y + h / 2 },
    { x: x + w / 2, y: y + h },
    { x, y: y + h / 2 },
    { x: x + w / 2, y },
  ][side] as Point;

const boxes = fc.record({
  x: fc.integer({ min: -600, max: 600 }),
  y: fc.integer({ min: -600, max: 600 }),
  w: fc.integer({ min: 20, max: 400 }),
  h: fc.integer({ min: 20, max: 400 }),
});
const twoApart = fc.tuple(boxes, boxes).filter(([a, b]) => !overlaps(a, b));
const sides = fc.constantFrom(...SIDES);

function legs(path: readonly Point[]): [Point, Point][] {
  return path.slice(1).map((to, index) => [path[index] as Point, to]);
}
/** Whether a level or upright leg goes through the inside of a box. */
const through = ([a, b]: [Point, Point], { x, y, w, h }: Bounds) =>
  Math.max(a.x, b.x) > x + 0.1 &&
  Math.min(a.x, b.x) < x + w - 0.1 &&
  Math.max(a.y, b.y) > y + 0.1 &&
  Math.min(a.y, b.y) < y + h - 0.1;
const isSquare = ([a, b]: [Point, Point]) =>
  Math.abs(a.x - b.x) < 0.02 || Math.abs(a.y - b.y) < 0.02;

describe("an elbow", () => {
  test("goes level and upright, through neither box, whatever the sides it is held by", () => {
    fc.assert(
      fc.property(twoApart, sides, sides, ([a, b], from, to) => {
        const path = elbow(about(a, [from]), about(b, [to]));
        expect(path[0]).toEqual(sideAt(a, from));
        expect(path.at(-1)).toEqual(sideAt(b, to));
        for (const leg of legs(path)) {
          expect(isSquare(leg)).toBe(true);
          expect(through(leg, a) || through(leg, b)).toBe(false);
        }
      }),
      { numRuns: 1000 },
    );
  });

  test("never turns back on itself", () => {
    fc.assert(
      fc.property(twoApart, ([a, b]) => {
        const ways = legs(elbow(about(a), about(b))).map(([p, q]) => [
          Math.sign(Math.round(q.x - p.x)),
          Math.sign(Math.round(q.y - p.y)),
        ]);
        for (const [index, way] of ways.slice(1).entries()) {
          const [x = 0, y = 0] = ways[index] ?? [];
          expect(x * (way[0] ?? 0) + y * (way[1] ?? 0)).toBeGreaterThanOrEqual(0);
        }
      }),
    );
  });

  test("goes from the sides that look at each other, and turns halfway", () => {
    const a = { x: 0, y: 0, w: 100, h: 100 };
    expect(elbow(about(a), about({ x: 300, y: 60, w: 100, h: 100 }))).toEqual([
      { x: 100, y: 50 },
      { x: 200, y: 50 },
      { x: 200, y: 110 },
      { x: 300, y: 110 },
    ]);
    expect(elbow(about(a), about({ x: 0, y: 200, w: 100, h: 100 }))).toEqual([
      { x: 50, y: 100 },
      { x: 50, y: 200 },
    ]);
  });

  test("follows the lines placed by hand, wherever the boxes go", () => {
    fc.assert(
      fc.property(twoApart, fc.integer({ min: -900, max: 900 }), ([a, b], y) => {
        const path = elbow(about(a), about(b), [
          { x: 0, y },
          { x: 10, y },
        ]);
        const along = legs(path).filter(([p, q]) => p.y === y && q.y === y && p.x !== q.x);
        expect(along.length).toBeGreaterThan(0);
        for (const leg of legs(path)) expect(isSquare(leg)).toBe(true);
      }),
    );
  });

  test("answers for boxes over each other, one in the other, the same, and any bends", () => {
    const points = fc.array(
      fc.record({ x: fc.integer({ min: -99, max: 99 }), y: fc.integer({ min: -99, max: 99 }) }),
      { maxLength: 98 },
    );
    fc.assert(
      fc.property(boxes, boxes, points, (a, b, bends) => {
        const path = elbow(about(a), about(b), bends);
        expect(path.length).toBeGreaterThan(1);
        for (const leg of legs(path)) expect(isSquare(leg)).toBe(true);
      }),
    );
  });
});
