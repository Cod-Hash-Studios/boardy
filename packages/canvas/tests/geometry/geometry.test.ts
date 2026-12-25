import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import type { Bounds, Point } from "../../src/geometry/bounds";
import { Geometry } from "../../src/geometry/geometry";

const number = (min: number, max: number) =>
  fc.double({ min, max, noNaN: true, noDefaultInfinity: true });
const point: fc.Arbitrary<Point> = fc.record({ x: number(-200, 200), y: number(-200, 200) });
const box: fc.Arbitrary<Bounds> = fc.record({
  x: number(-100, 100),
  y: number(-100, 100),
  w: number(1, 150),
  h: number(1, 150),
});
const angle = number(-Math.PI, Math.PI);
/** Closer than this, rounding decides which side of a line a point is on. */
const ROUNDING = 1e-6;

const middle = ({ x, y, w, h }: Bounds) => ({ x: x + w / 2, y: y + h / 2 });

function turn({ x, y }: Point, by: number, about: Point): Point {
  const [cos, sin] = [Math.cos(by), Math.sin(by)];
  return {
    x: about.x + (x - about.x) * cos - (y - about.y) * sin,
    y: about.y + (x - about.x) * sin + (y - about.y) * cos,
  };
}

const corners = ({ x, y, w, h }: Bounds): Point[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

/** The widest gap a line at one of the two shapes' slopes leaves between them; below zero, they meet. */
function gap(a: readonly Point[], b: readonly Point[]): number {
  let widest = Number.NEGATIVE_INFINITY;
  for (const shape of [a, b]) {
    for (const [at, from] of shape.entries()) {
      const to = shape[(at + 1) % shape.length] as Point;
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      if (length === 0) continue;
      // Along the side as well as across it, for a shape that is a line.
      for (const [nx, ny] of [
        [(to.y - from.y) / length, (from.x - to.x) / length],
        [(to.x - from.x) / length, (to.y - from.y) / length],
      ] as const) {
        const onto = (points: readonly Point[]) => points.map(({ x, y }) => x * nx + y * ny);
        const [p, q] = [onto(a), onto(b)];
        widest = Math.max(widest, Math.min(...q) - Math.max(...p), Math.min(...p) - Math.max(...q));
      }
    }
  }
  return widest;
}

describe("a rectangle", () => {
  test("is as far as its unturned self is from the point turned back", () => {
    fc.assert(
      fc.property(box, angle, point, fc.boolean(), (one, by, from, filled) => {
        const at = turn(from, -by, middle(one));
        const across = Math.max(one.x - at.x, at.x - one.x - one.w);
        const down = Math.max(one.y - at.y, at.y - one.y - one.h);
        const outside = Math.hypot(Math.max(0, across), Math.max(0, down));
        const inside = Math.max(across, down) < 0;
        const expected = inside ? (filled ? 0 : -Math.max(across, down)) : outside;
        expect(Geometry.rectangle(one, filled, by).distanceTo(from)).toBeCloseTo(expected, 6);
      }),
    );
  });

  test("is taken by a marquee that meets it, by its line alone when it is not filled", () => {
    fc.assert(
      fc.property(box, angle, box, (one, by, marquee) => {
        const shape = corners(one).map((corner) => turn(corner, by, middle(one)));
        const apart = gap(shape, corners(marquee));
        fc.pre(Math.abs(apart) > ROUNDING);
        expect(Geometry.rectangle(one, true, by).touches(marquee)).toBe(apart < 0);
        const unturned = corners(marquee).map((corner) => turn(corner, -by, middle(one)));
        const within = Math.min(
          ...unturned.flatMap(({ x, y }) => [
            x - one.x,
            one.x + one.w - x,
            y - one.y,
            one.y + one.h - y,
          ]),
        );
        fc.pre(Math.abs(within) > ROUNDING);
        expect(Geometry.rectangle(one, false, by).touches(marquee)).toBe(apart < 0 && within < 0);
      }),
    );
  });
});

describe("an ellipse", () => {
  test("holds what its equation holds, to a tenth of a pixel", () => {
    fc.assert(
      fc.property(box, angle, point, (one, by, from) => {
        const about = middle(one);
        const at = turn(from, -by, about);
        const reach = Math.hypot((at.x - about.x) / (one.w / 2), (at.y - about.y) / (one.h / 2));
        // Along the ray from its middle, how far the point is past the curve.
        const past = Math.hypot(at.x - about.x, at.y - about.y) * (1 - 1 / (reach || 1));
        fc.pre(Math.abs(past) > 0.2);
        const distance = Geometry.ellipse(one, true, by).distanceTo(from);
        expect(distance === 0).toBe(past < 0);
        if (past > 0) expect(distance).toBeLessThanOrEqual(past + 0.2);
      }),
    );
  });

  test("reaches the four sides of its box", () => {
    fc.assert(
      fc.property(box, (one) => {
        const { bounds } = Geometry.ellipse(one, true);
        for (const side of ["x", "y", "w", "h"] as const) {
          expect(bounds[side]).toBeCloseTo(one[side], 6);
        }
      }),
    );
  });
});

describe("a line", () => {
  const line = fc.array(point, { minLength: 1, maxLength: 12 });

  test("is as near as the nearest of its points, however finely it is cut", () => {
    fc.assert(
      fc.property(line, point, (points, from) => {
        let nearest = Number.POSITIVE_INFINITY;
        const cuts = 200;
        let longest = 0;
        for (const [index, start] of points.entries()) {
          const end = points[index + 1] ?? start;
          longest = Math.max(longest, Math.hypot(end.x - start.x, end.y - start.y));
          for (let cut = 0; cut <= cuts; cut++) {
            const x = start.x + ((end.x - start.x) * cut) / cuts;
            const y = start.y + ((end.y - start.y) * cut) / cuts;
            nearest = Math.min(nearest, Math.hypot(x - from.x, y - from.y));
          }
        }
        const distance = Geometry.line(points).distanceTo(from);
        expect(distance).toBeLessThanOrEqual(nearest + ROUNDING);
        expect(distance).toBeGreaterThanOrEqual(nearest - longest / cuts - ROUNDING);
      }),
    );
  });

  test("is taken by a marquee when one of its parts is", () => {
    fc.assert(
      fc.property(line, box, (points, marquee) => {
        const gaps = points.map((from, index) =>
          gap([from, points[index + 1] ?? from], corners(marquee)),
        );
        fc.pre(gaps.every((apart) => Math.abs(apart) > ROUNDING));
        const met = gaps.some((apart) => apart < 0);
        expect(Geometry.line(points).touches(marquee)).toBe(met);
      }),
    );
  });
});

describe("a polygon and a group", () => {
  test("a line that crosses itself is filled in its middle, as a canvas fills it", () => {
    const star = [0, 2, 4, 1, 3].map((tip) =>
      turn({ x: 0, y: -100 }, (tip * 2 * Math.PI) / 5, { x: 0, y: 0 }),
    );
    expect(Geometry.polygon(star, true).distanceTo({ x: 0, y: 0 })).toBe(0);
    expect(Geometry.polygon(star, false).distanceTo({ x: 0, y: 0 })).toBeGreaterThan(30);
  });

  test("a group is as near as its nearest part, taken with any, and its box holds them all", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(box, angle), { minLength: 1, maxLength: 5 }),
        point,
        box,
        (made, from, marquee) => {
          const parts = made.map(([one, by]) => Geometry.rectangle(one, false, by));
          const group = Geometry.group(parts);
          expect(group.distanceTo(from)).toBe(
            Math.min(...parts.map((part) => part.distanceTo(from))),
          );
          expect(group.touches(marquee)).toBe(parts.some((part) => part.touches(marquee)));
          expect(group.bounds.x).toBe(Math.min(...parts.map(({ bounds }) => bounds.x)));
          expect(group.bounds.y + group.bounds.h).toBeCloseTo(
            Math.max(...parts.map(({ bounds }) => bounds.y + bounds.h)),
            6,
          );
        },
      ),
    );
  });

  test("a geometry of no point is refused", () => {
    expect(() => Geometry.line([])).toThrow("one point at least");
    expect(() => Geometry.group([])).toThrow("one point at least");
  });
});
