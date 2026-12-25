import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { curveTo, inkOf, pressuresBySpeed } from "../../src/freehand/ink";
import type { Point } from "../../src/geometry/bounds";
import { Geometry } from "../../src/geometry/geometry";
import { thicknessOf } from "../../src/shapes/line-width";

const spot = fc.record({
  x: fc.integer({ min: -200, max: 200 }),
  y: fc.integer({ min: -200, max: 200 }),
});
/** As a hand goes, by steps near and far, its turns sharp and its stops included. */
const near = fc.record({ x: fc.integer({ min: -9, max: 9 }), y: fc.integer({ min: -9, max: 9 }) });
const hand = fc.array(fc.oneof(near, near, spot), { minLength: 1, maxLength: 40 }).map((steps) => {
  let at: Point = { x: 0, y: 0 };
  return [
    at,
    ...steps.map((step) => {
      at = { x: at.x + step.x, y: at.y + step.y };
      return at;
    }),
  ];
});
const width = fc.constantFrom({}, { width: 2 }, { width: 4 }, { width: 2, unit: 8 });

describe("the ink of a stroke", () => {
  test("goes through each of its points, and never loops past them", () => {
    fc.assert(
      fc.property(hand, width, (points, wide) => {
        const ink = inkOf({ points, ...wide });
        const line = Geometry.line(ink);
        for (const point of points) expect(line.distanceTo(point)).toBeLessThan(1e-9);
        const straight = Geometry.line(points);
        const longest = Math.max(
          ...points.map((to, at) => {
            const from = points[at - 1] ?? to;
            return Math.hypot(to.x - from.x, to.y - from.y);
          }),
        );
        for (const point of ink) {
          expect(straight.distanceTo(point)).toBeLessThanOrEqual(longest / 3 + 1e-9);
        }
      }),
    );
  });

  test("what is drawn does not change as the hand goes on, but for the side it was on", () => {
    fc.assert(
      fc.property(hand, width, spot, (points, wide, next) => {
        const last = points.at(-1) ?? next;
        const more = [...points, { x: last.x + next.x, y: last.y + next.y }];
        const pressures = more.map(({ x, y }) => Math.abs(Math.sin(x + y)));
        const was = inkOf({ points, pressures, ...wide });
        const flatness = Math.max(0.1, thicknessOf(wide) / 50);
        const settled = was.length - curveTo(points, points.length - 1, flatness).length;
        expect(settled).toBeGreaterThan(0);
        const now = inkOf({ points: more, pressures, ...wide });
        expect(now.slice(0, settled)).toEqual(was.slice(0, settled));
      }),
    );
  });

  test("is as wide at each point as it was pressed there, whatever its speed", () => {
    const points = [0, 2, 40, 300].map((x) => ({ x, y: 0 }));
    const half = (pressures: readonly number[], x: number) =>
      inkOf({ points, pressures, width: 2 }).find((one) => one.x === x)?.r ?? 0;
    // 4.25 widths, by the sine of the pressure: what the editor before this engine drew.
    const wide = (pressure: number) => 2 * 4.25 * Math.sin(((0.2 + 0.6 * pressure) * Math.PI) / 2);
    for (const [at, { x }] of points.entries()) {
      const pressures = [0, 0.2, 1, 0.6];
      expect(half(pressures, x)).toBeCloseTo(wide(pressures[at] ?? 0), 9);
    }
  });

  test("one kept before its pressure was is as wide as it was, past what a pressure draws", () => {
    let x = 0;
    const steps = [...Array(20).fill(4), ...Array(40).fill(20)];
    const points = [0, ...steps].map((step) => {
      x += step;
      return { x, y: 0 };
    });
    const wide = (line: Parameters<typeof inkOf>[0], at: number) =>
      2 * (inkOf(line).find((one) => one.x >= at)?.r ?? 0);
    expect(wide({ points }, 0)).toBeCloseTo(2.6266, 4);
    expect(wide({ points }, 200)).toBeCloseTo(1.7073, 4);
    expect(wide({ points }, 880)).toBeCloseTo(2.2843, 4);
    // One drawn now is as thin as the lightest pressure, no less.
    const pressures = pressuresBySpeed({ points });
    expect(wide({ points, pressures }, 200)).toBeCloseTo(2.6266, 4);
  });

  test("not told, is wider where the hand went slow, and one width where it went at one speed", () => {
    const at = (steps: readonly number[]) => {
      let x = 0;
      return [0, ...steps].map((step) => {
        x += step;
        return { x, y: 0 };
      });
    };
    /** How wide it is at `x`, for once where it begins. */
    const share = (points: readonly Point[], x: number) => {
      const ink = inkOf({ points, width: 2 });
      return (ink.find((one) => one.x >= x)?.r ?? 0) / (ink[0]?.r ?? 1);
    };
    const even = at(Array.from({ length: 20 }, () => 4));
    for (let x = 0; x <= 80; x += 4) expect(share(even, x)).toBeCloseTo(1, 9);
    const slows = at([...Array(20).fill(20), ...Array(60).fill(2)]);
    expect(share(slows, 480)).toBeGreaterThan(1.25);
    const hurries = at([...Array(60).fill(2), ...Array(20).fill(20)]);
    expect(share(hurries, 300)).toBeLessThan(0.75);
  });
});
