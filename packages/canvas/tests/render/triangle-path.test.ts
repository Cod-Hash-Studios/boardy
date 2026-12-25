import { expect, test } from "bun:test";
import fc from "fast-check";
import type { Point } from "../../src/geometry/bounds";
import { addInside, addLine, noTriangles, type Triangles } from "../../src/render/ribbon";
import { edgesOf } from "../../src/render/triangle-path";

/** How far a point is from the way from `a` to `b`, over nought on a canvas's right hand. */
const sideOf = (a: Point, b: Point, { x, y }: Point) =>
  ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / (Math.hypot(b.x - a.x, b.y - a.y) || 1);

/** Whether a path of these parts, all of one way round, is filled at a point. */
const isFilled = (triangles: Triangles, point: Point) =>
  edgesOf(triangles).some((part) =>
    part.every((from, at) => sideOf(from, part[(at + 1) % part.length] ?? from, point) >= -1e-6),
  );

const across = fc.double({ min: -1, max: 1, noNaN: true });
const density = fc.double({ min: 0.05, max: 8, noNaN: true });
const direction = fc.double({ min: 0, max: 2 * Math.PI, noNaN: true });

test("a line is filled to its own width, whatever the zoom its edges were softened for", () => {
  fc.assert(
    fc.property(
      direction,
      density,
      fc.double({ min: 1, max: 40, noNaN: true }),
      across,
      (way, by, wide, part) => {
        // In device pixels: from a pixel wide, a line is whole.
        const r = wide / 2 / by;
        const [dx, dy] = [Math.cos(way), Math.sin(way)];
        const line = noTriangles();
        const to = { x: 100 * r * dx, y: 100 * r * dy, r };
        addLine(line, [{ x: 0, y: 0, r }, to], false, by);
        const at = (off: number) => ({ x: 50 * r * dx - off * dy, y: 50 * r * dy + off * dx });
        expect(isFilled(line, at(part * r * 0.99))).toBe(true);
        expect(isFilled(line, at(Math.sign(part || 1) * r * (1.01 + Math.abs(part))))).toBe(false);
      },
    ),
  );
});

test("a line thinner than a pixel is as faint as it is thin", () => {
  fc.assert(
    fc.property(density, fc.double({ min: 0.05, max: 0.95, noNaN: true }), (by, wide) => {
      const line = noTriangles();
      const r = wide / 2 / by;
      addLine(
        line,
        [0, 100].map((x) => ({ x: x / by, y: 0, r })),
        false,
        by,
      );
      const reach = Math.max(
        ...edgesOf(line).flatMap((part) => part.flatMap(({ x, y }) => (x === 0 ? [y] : []))),
      );
      expect(Math.max(...line.alphas) * reach).toBeCloseTo(r, 6);
    }),
  );
});

test("the inside of a shape is filled to its outline", () => {
  fc.assert(
    fc.property(density, across, across, (by, across, down) => {
      const [w, h] = [400 / by, 300 / by];
      const inside = noTriangles();
      const corners = [
        ...[
          { x: -w, y: -h },
          { x: w, y: -h },
        ],
        ...[
          { x: w, y: h },
          { x: -w, y: h },
        ],
      ];
      addInside(inside, corners, by);
      expect(isFilled(inside, { x: across * w * 0.99, y: down * h * 0.99 })).toBe(true);
      expect(isFilled(inside, { x: across * w, y: 1.01 * h })).toBe(false);
    }),
  );
});

test("all the parts of a line go round one way, or two would cut a hole where they meet", () => {
  const place = fc.record({
    x: fc.integer({ min: -100, max: 100 }),
    y: fc.integer({ min: -100, max: 100 }),
    r: fc.integer({ min: 1, max: 20 }),
  });
  // From a pixel wide: a dot far under it is drawn by nothing at all.
  const near = fc.double({ min: 1, max: 8, noNaN: true });
  fc.assert(
    fc.property(fc.array(place, { minLength: 1, maxLength: 12 }), near, (points, by) => {
      const line = noTriangles();
      addLine(line, points, false, by);
      const turns = edgesOf(line).map((part) =>
        part.reduce((sum, from, at) => {
          const to = part[(at + 1) % part.length] ?? from;
          return sum + from.x * to.y - to.x * from.y;
        }, 0),
      );
      expect(turns.length).toBeGreaterThan(0);
      expect(turns.filter((turn) => turn < -1e-6)).toEqual([]);
    }),
  );
});
