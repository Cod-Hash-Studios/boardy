import { describe, expect, test } from "bun:test";
import { EraserTool } from "../../src/freehand/eraser-tool";
import { inkOf, strokeOutline } from "../../src/freehand/ink";
import { PencilTool } from "../../src/freehand/pencil-tool";
import { Trail } from "../../src/freehand/trail";
import type { Point } from "../../src/geometry/bounds";
import { Geometry } from "../../src/geometry/geometry";
import type { BoardItem, Stroke } from "../../src/model/board-item";
import { SelectTool } from "../../src/tools/select-tool";
import type { Constraint } from "../../src/tools/tool";
import { setUp } from "../tools/boards";

/** A hand that writes loops, slower where it turns, heard every 8 ms. */
const written = (seconds: number) =>
  Array.from({ length: seconds * 125 }, (_, at) => {
    const t = at * 8;
    return { x: t * 0.15 + 25 * Math.cos(t / 90), y: 30 * Math.sin(t / 90), time: t };
  });
const trailOf = (path: readonly (Point & { time: number })[], zoom = 1) => {
  const [first = { x: 0, y: 0, time: 0 }] = path;
  const trail = new Trail(first, first.time);
  for (const { time, ...point } of path) trail.add(point, time, zoom);
  return { trail, first };
};
const stroke = (item: BoardItem | undefined): Stroke => {
  if (item?.typeName !== "object" || item.kind !== "draw") throw new Error("Not a stroke");
  return item;
};

describe("the trail of a hand", () => {
  test("follows the hand closely, and ends where it is", () => {
    const path = written(3);
    const { trail, first } = trailOf(path);
    const line = Geometry.line(inkOf({ points: trail.points }));
    for (const { x, y } of path) {
      expect(line.distanceTo({ x: x - first.x, y: y - first.y })).toBeLessThan(3);
    }
    const last = path.at(-1) ?? first;
    const tip = trail.points.at(-1) ?? first;
    expect(Math.hypot(tip.x - last.x + first.x, tip.y - last.y + first.y)).toBeLessThan(0.51);
  });

  test("keeps what it kept while the hand goes on", () => {
    const path = written(2);
    const trail = new Trail(path[0] ?? { x: 0, y: 0 }, 0);
    let was: Point[] = [];
    for (const { time, ...point } of path) {
      trail.add(point, time, 1);
      const kept = trail.points.slice(0, -1);
      expect(kept.slice(0, was.length)).toEqual(was);
      was = kept;
    }
  });

  test("is thinned with its line and its widths as they were", () => {
    const { trail } = trailOf(written(4));
    const all = trail.points;
    const few = trail.ended(1);
    expect(few.points.length).toBeLessThan(all.length * 0.55);
    expect(few.pressures.length).toBe(few.points.length);
    // As it was under the hand, to the last.
    const before = inkOf({ points: all, pressures: trail.pressures, width: 4 });
    const after = inkOf({ ...few, width: 4 });
    const line = Geometry.line(after);
    for (const point of before) {
      expect(line.distanceTo(point)).toBeLessThan(0.6);
      // Where the line crosses itself, two parts of it are near.
      const near = after.filter(({ x, y }) => Math.hypot(x - point.x, y - point.y) < 4);
      const off = Math.min(...near.map(({ r }) => Math.abs(r - point.r)));
      expect(off).toBeLessThan(point.r * 0.05);
    }
  });

  test("keeps how hard a pen pressed, thinned with its points", () => {
    const [first = { x: 0, y: 0, time: 0 }, ...path] = written(4);
    // From light to hard, over the whole line.
    const hard = (time: number) => 0.1 + (0.8 * time) / 4000;
    const trail = new Trail(first, 0, {}, hard(0));
    for (const { time, ...point } of path) trail.add(point, time, 1, hard(time));
    const { points, pressures } = trail.ended(1);
    expect(points.length).toBeLessThan(trail.points.length * 0.55);
    expect(pressures).toHaveLength(points.length);
    for (const [at, pressure] of pressures.entries()) {
      expect(pressure).toBeCloseTo(hard((at / (points.length - 1)) * 4000), 1);
    }
    const always = new Trail(first, 0, {}, 0.5);
    for (const { time, ...point } of path) always.add(point, time, 1, 0.5);
    // A pen that cannot tell it is at half: its speed tells it, as a mouse's.
    expect(always.ended(1)).toEqual(trailOf(written(4)).trail.ended(1));
  });

  test("loses its trembling", () => {
    const shaken = Array.from({ length: 200 }, (_, at) => ({
      ...{ x: at * 3, y: at % 2 === 0 ? 1 : -1, time: at * 8 },
    }));
    const { trail } = trailOf(shaken);
    const { bounds } = Geometry.line(trail.points.slice(5, -1));
    expect(bounds.h).toBeLessThan(1.2);
  });

  test("holds the API's thousand points however long it is, and a hand at rest adds none", () => {
    const { trail, first } = trailOf(written(120));
    expect(trail.points.length).toBeLessThanOrEqual(1000);
    expect(trail.points.length).toBeGreaterThan(400);
    const pen = new Trail(first, 0, {}, 0.2);
    for (const { time, ...point } of written(120)) pen.add(point, time, 1, 0.2);
    expect(pen.pressures).toEqual(pen.points.map(() => 0.2));
    const still = new Trail({ x: 0, y: 0 }, 0);
    for (let time = 0; time < 60_000; time += 8) still.add({ x: 0.2, y: 0 }, time, 1);
    expect(still.points).toHaveLength(2);
  });
});

describe("the pencil", () => {
  const setPencil = () => {
    const pencil = new PencilTool(() => ({ color: "#112233" }));
    const all = setUp([], {
      ...{ tools: [new SelectTool(), pencil], outlines: [strokeOutline] },
    });
    all.hand.key("p");
    return all;
  };

  test("draws a stroke that fits its box, in one step, and stays in hand", () => {
    const { store, editor, hand, selected } = setPencil();
    hand.press(300, 300);
    for (const { x, y } of written(1)) hand.move(280 + x, 300 + y);
    hand.release(420, 300);
    const drawn = stroke(store.get("new-1"));
    const { bounds } = Geometry.line(drawn.points);
    expect([drawn.w, drawn.h]).toEqual([bounds.w, bounds.h]);
    expect(drawn).toMatchObject({ x: 300, y: 300, width: 2, color: "#112233", parentId: null });
    expect(drawn.points[0]).toEqual({ x: 0, y: 0 });
    expect(drawn.points.at(-1)).toEqual({ x: 120, y: 0 });
    expect([editor.tool, selected()]).toEqual(["pencil", []]);
    editor.undo();
    expect([store.size, editor.history.canUndo]).toEqual([0, false]);
  });

  test("is pressed, passed over and rubbed out by all the ink it is drawn in, and by nothing past it", () => {
    const pencil = new PencilTool(() => ({ width: 4, unit: 4 }));
    const { store, editor, hand } = setUp([], {
      ...{ tools: [new SelectTool(), pencil, new EraserTool()], outlines: [strokeOutline] },
    });
    hand.key("p");
    hand.drag([100, 300], [300, 300]);
    const ink = inkOf(stroke(store.get("new-1")));
    const edge = ink.map(({ x, r }) => ({ x: 100 + x, y: 300 + r - 1 }));
    expect(Math.min(...edge.map(({ y }) => y))).toBeGreaterThan(300 + 16 / 2);
    expect(edge.filter((at) => editor.board.at(at, 0)?.id !== "new-1")).toEqual([]);
    const past = 300 + Math.max(...ink.map(({ r }) => r)) + 1;
    expect(editor.board.at({ x: 200, y: past }, 0)).toBeNull();
    const { x, y } = edge[Math.floor(edge.length / 2)] ?? { x: 0, y: 0 };
    hand.key("e");
    // The eraser takes what is 6 pixels from it.
    hand.drag([x - 5, past + 7], [x + 5, past + 7]);
    expect(store.size).toBe(1);
    hand.click(x, y);
    expect(store.size).toBe(0);
    editor.undo();
    hand.drag([x - 5, y], [x + 5, y]);
    expect(store.size).toBe(0);
  });

  test("stays in the section it is dropped in", () => {
    const home: Constraint = ({ ids }, editor) => ({
      drop: () => editor.write(editor.board.items(ids).map((item) => ({ ...item, parentId: "s" }))),
    });
    const { store, hand } = setUp([], { tools: [new PencilTool()], constraints: [home] });
    hand.drag([0, 0], [90, 40]);
    hand.click(300, 300);
    expect([...store.values()].map(({ parentId }) => parentId)).toEqual(["s", "s"]);
  });

  test("leaves a dot by a click, and nothing by Escape", () => {
    const { store, editor, hand, selected } = setPencil();
    hand.click(50, 60);
    expect(stroke(store.get("new-1"))).toMatchObject({ x: 50, y: 60, w: 0, h: 0 });
    hand.press(100, 100);
    hand.move(150, 150);
    expect(store.size).toBe(2);
    hand.key("Escape");
    expect(store.size).toBe(1);
    editor.take();
    hand.click(52, 60);
    expect(selected()).toEqual(["new-1"]);
  });
});
