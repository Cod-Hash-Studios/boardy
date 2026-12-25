import { describe, expect, test } from "bun:test";
import { pathOf } from "../../src/arrows/arrows";
import { enclosing } from "../../src/geometry/bounds";
import type { BoardObject } from "../../src/model/board-item";
import { boundsOf, cutOf, isAlike } from "../../src/render/drawing-cut";
import type { Triangles } from "../../src/render/ribbon";
import type { Drawing } from "../../src/render/scene";
import { arrow, place, shape } from "../tools/boards";

const drawing = (object: BoardObject): Drawing => ({
  object,
  order: 0,
  ink: 0,
  wordsInk: 0,
  ...(object.kind === "arrow" ? { path: pathOf(object, undefined, undefined) } : {}),
});

const boxOf = ({ points }: Triangles) => {
  const pairs = Array.from({ length: points.length / 2 }, (_, at) => ({
    x: points[2 * at] ?? 0,
    y: points[2 * at + 1] ?? 0,
    w: 0,
    h: 0,
  }));
  return enclosing(pairs) ?? place(0, 0, 0, 0);
};

describe("what is drawn of an object", () => {
  const objects: BoardObject[] = [
    shape("rectangle", place(300, 200, 100, 60), { width: 4 }),
    shape("round", place(-300, 200, 100, 60), { round: true, dash: "dashed" }),
    shape("turned", place(300, 200, 200, 20), { angle: 90, width: 4, unit: 4 }),
    shape("ellipse", place(0, 0, 100, 60), { shape: "ellipse", dash: "dotted" }),
    shape("diamond", place(0, 0, 100, 60), { shape: "diamond", angle: 30 }),
    arrow("straight", { x: 500, y: 500 }, { x: -200, y: 80 }, { width: 4 }),
    arrow("elbow", { x: 500, y: 500 }, { x: 300, y: 200 }, { route: "elbow", tail: "arrow" }),
    arrow("curve", { x: 0, y: 0 }, { x: 300, y: 200 }, { route: "curve", dash: "dashed" }),
    {
      id: "stroke",
      typeName: "object",
      kind: "draw",
      parentId: null,
      color: null,
      ...place(40, 40, 50, 30),
      points: [
        { x: 0, y: 0 },
        { x: 50, y: 10 },
        { x: 20, y: 30 },
      ],
    },
  ];
  for (const object of objects) {
    test(`${object.id} stays in the box it is looked for by, at any zoom`, () => {
      const box = boundsOf(drawing(object));
      for (const density of [0.05, 1, 8]) {
        const { line } = cutOf(drawing(object), density, null);
        const drawn = boxOf(line);
        const air = 1 / density;
        expect(line.corners.length).toBeGreaterThan(0);
        expect(object.x + drawn.x).toBeGreaterThan(box.x - air);
        expect(object.y + drawn.y).toBeGreaterThan(box.y - air);
        expect(object.x + drawn.x + drawn.w).toBeLessThan(box.x + box.w + air);
        expect(object.y + drawn.y + drawn.h).toBeLessThan(box.y + box.h + air);
      }
    });
  }

  test("a stroke is as wide as boards show it: wider where the hand was slow", () => {
    const stroke = (gap: number): BoardObject => ({
      id: "stroke",
      typeName: "object",
      kind: "draw",
      parentId: null,
      color: null,
      ...place(0, 0, 500, 0),
      width: 2,
      points: Array.from({ length: 1 + 500 / gap }, (_, at) => ({ x: at * gap, y: 0 })),
    });
    const wide = (gap: number) => boxOf(cutOf(drawing(stroke(gap)), 8, null).line).h;
    // Measured on an image of the board's first engine: 4.25 widths, by the sine of the pressure.
    expect(wide(1)).toBeCloseTo(2 * 2 * 4.25 * Math.sin((0.8 - 0.6 / 8.5) * (Math.PI / 2)), 0);
    expect(wide(50)).toBeLessThan(wide(1) / 2);
  });

  test("an unfilled shape has no inside, a filled one has", () => {
    const box = place(0, 0);
    const { fill: _fill, ...bare } = shape("a", box);
    expect(cutOf(drawing(bare), 1, null).inside).toBeNull();
    expect(cutOf(drawing(shape("a", box)), 1, null).inside?.corners.length).toBeGreaterThan(0);
  });

  test("weighs less the farther it is seen from, and a dash too fine to tell costs none", () => {
    const line = arrow("a", { x: 0, y: 0 }, { x: 9000, y: 0 }, { dash: "dashed" });
    const weigh = (density: number) => cutOf(drawing(line), density, null).line.corners.length;
    expect(weigh(0.05)).toBeLessThan(weigh(1) / 20);
  });
});

test("an object moved, or put higher in the pile, is not cut again; one changed is", () => {
  const was = drawing(shape("a", place(0, 0)));
  const now = (more: Partial<Drawing>, object = was.object) => ({ ...was, ...more, object });
  expect(isAlike(was, now({ order: 4 }, { ...was.object, x: 30, layer: 2 }))).toBe(true);
  expect(isAlike(was, now({}, { ...was.object, w: 30 }))).toBe(false);
  expect(isAlike(was, now({ wordsInk: 0xffffff }))).toBe(false);
  const line = arrow("b", { x: 0.1, y: 0 }, { x: 300, y: 200 }, { route: "curve" });
  const drawn = drawing(line);
  expect(isAlike(drawn, drawing({ ...line, x: line.x + 130 }))).toBe(true);
  // Its own fields as they were, one end followed what it is bound to.
  const [first, ...rest] = drawn.path?.points ?? [];
  const bent = { ...drawn, path: { ...drawn.path, points: [{ x: 9, y: 9 }, ...rest] } };
  expect(first).toBeDefined();
  expect(isAlike(drawn, bent as Drawing)).toBe(false);
  expect(isAlike(was, now({}, { ...was.object, dash: "dashed" } as BoardObject))).toBe(false);
});
