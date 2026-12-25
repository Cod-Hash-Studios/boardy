import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import type { Point } from "../../src/geometry/bounds";
import {
  addInside,
  addLine,
  dashed,
  noTriangles,
  outside,
  type Triangles,
} from "../../src/render/ribbon";

/** How opaque a point of the board comes out, each triangle over the last, as the GPU mixes them. */
function opacityAt({ points, alphas, corners }: Triangles, { x, y }: Point): number {
  let left = 1;
  for (let at = 0; at < corners.length; at += 3) {
    const [a, b, c] = corners.slice(at, at + 3).map((corner) => ({
      x: points[2 * corner] ?? Number.NaN,
      y: points[2 * corner + 1] ?? Number.NaN,
      alpha: alphas[corner] ?? Number.NaN,
    }));
    if (!a || !b || !c) throw new Error("a triangle has three corners");
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(area) < 1e-12) continue;
    const u = ((x - a.x) * (c.y - a.y) - (c.x - a.x) * (y - a.y)) / area;
    const v = ((b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y)) / area;
    if (u < 0 || v < 0 || u + v > 1) continue;
    left *= 1 - (a.alpha + u * (b.alpha - a.alpha) + v * (c.alpha - a.alpha));
  }
  return 1 - left;
}

const lineOf = (points: readonly Point[], r: number) => points.map((point) => ({ ...point, r }));

const distanceTo = (line: readonly Point[], { x, y }: Point) =>
  Math.min(
    ...line.slice(1).map((to, at) => {
      const from = line[at] ?? to;
      const [w, h] = [to.x - from.x, to.y - from.y];
      const along = ((x - from.x) * w + (y - from.y) * h) / (w * w + h * h || 1);
      const on = Math.min(1, Math.max(0, along));
      return Math.hypot(x - from.x - on * w, y - from.y - on * h);
    }),
  );

const place = fc.record({
  x: fc.integer({ min: -100, max: 100 }),
  y: fc.integer({ min: -100, max: 100 }),
});

describe("a line cut in triangles", () => {
  test("covers what is within its half width, round at its bends and its ends, and nothing past", () => {
    fc.assert(
      fc.property(
        fc.array(place, { minLength: 2, maxLength: 6 }),
        place,
        fc.integer({ min: 2, max: 20 }),
        fc.constantFrom(0.5, 1, 4),
        (points, spot, r, density) => {
          const cut = noTriangles();
          addLine(cut, lineOf(points, r), false, density);
          const away = distanceTo(points, spot);
          const opacity = opacityAt(cut, spot);
          // A pixel at the edge, half of it for the points left out, half for the round ends' sides.
          if (away < r - 2 / density) expect(opacity).toBeGreaterThan(0.99);
          if (away > r + 2 / density) expect(opacity).toBe(0);
        },
      ),
    );
  });

  test("covers as much of the view thinner than a pixel as its width does", () => {
    for (const r of [0.05, 0.2, 0.5, 2]) {
      const cut = noTriangles();
      addLine(
        cut,
        lineOf(
          [
            { x: -50, y: 0 },
            { x: 50, y: 0 },
          ],
          r,
        ),
        false,
        1,
      );
      let covered = 0;
      for (let y = -4.995; y < 5; y += 0.01) covered += opacityAt(cut, { x: 0.3, y }) * 0.01;
      expect(covered).toBeCloseTo(2 * r, 1);
    }
  });

  test("closed, it has no end: its first corner is as whole as the others", () => {
    const corners = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 60 },
      { x: 0, y: 60 },
    ];
    const cut = noTriangles();
    addLine(cut, lineOf(corners, 5), true, 1);
    for (const corner of corners) expect(opacityAt(cut, corner)).toBeGreaterThan(0.99);
    expect(opacityAt(cut, { x: 0, y: 30 })).toBeGreaterThan(0.99);
    expect(opacityAt(cut, { x: 50, y: 30 })).toBe(0);
  });

  test("a point pressed and not moved is a dot", () => {
    const cut = noTriangles();
    addLine(cut, [{ x: 0, y: 0, r: 3 }], false, 1);
    expect(opacityAt(cut, { x: 1, y: 1 })).toBeGreaterThan(0.99);
    expect(opacityAt(cut, { x: 4, y: 0 })).toBe(0);
  });
});

test("the inside of a shape reaches its outline, whichever way it goes round, and no further", () => {
  const diamond = [
    { x: 50, y: 0 },
    { x: 100, y: 30 },
    { x: 50, y: 60 },
    { x: 0, y: 30 },
  ];
  for (const outline of [diamond, [...diamond].reverse()]) {
    const cut = noTriangles();
    addInside(cut, outline, 1);
    expect(opacityAt(cut, { x: 50, y: 30 })).toBe(1);
    expect(opacityAt(cut, { x: 12, y: 30 })).toBe(1);
    expect(opacityAt(cut, { x: 5, y: 5 })).toBe(0);
    expect(opacityAt(cut, { x: -3, y: 30 })).toBe(0);
  }
});

test("dashes follow the line's corners, and their lengths and gaps make its own", () => {
  const parts = dashed(
    [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ],
    6,
    3,
  );
  expect(parts).toEqual([
    [
      { x: 0, y: 0 },
      { x: 6, y: 0 },
    ],
    [
      { x: 9, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 5 },
    ],
    [
      { x: 10, y: 8 },
      { x: 10, y: 10 },
    ],
  ]);
});

test("a line is cut open where it goes through a box, and whole where it goes by", () => {
  const box = { x: 40, y: -10, w: 20, h: 20 };
  const through = [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 100, y: 0 },
  ];
  expect(outside(through, box)).toEqual([
    [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
    ],
    [
      { x: 60, y: 0 },
      { x: 100, y: 0 },
    ],
  ]);
  const by = through.map(({ x }) => ({ x, y: 30 }));
  expect(outside(by, box)).toEqual([by]);
});
