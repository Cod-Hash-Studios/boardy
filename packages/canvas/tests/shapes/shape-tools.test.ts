import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import type { BoardItem } from "../../src/model/board-item";
import { widthAt } from "../../src/shapes/line-width";
import { LineTool, ShapeTool } from "../../src/shapes/shape-tools";
import { SelectTool } from "../../src/tools/select-tool";
import type { Constraint } from "../../src/tools/tool";
import { setUp } from "../tools/boards";

const box = (item: BoardItem | undefined) => item && [item.x, item.y, item.w, item.h];
const tools = (): [SelectTool, ShapeTool, ShapeTool, LineTool] => [
  new SelectTool(),
  new ShapeTool("rectangle"),
  new ShapeTool("ellipse", () => ({ fill: "#00ff00", width: 4 })),
  new LineTool(),
];
const drawing = (letter: string, constraints: Constraint[] = []) => {
  const all = setUp([], { tools: tools(), constraints });
  all.hand.key(letter);
  return { ...all, drawn: () => all.store.get("new-1") };
};

describe("a shape drawn", () => {
  test("goes from the press to the pointer whichever way, is selected, and gives the first tool back", () => {
    const at = fc.integer({ min: 0, max: 900 });
    fc.assert(
      fc.property(at, at, at, at, (x, y, toX, toY) => {
        fc.pre(Math.hypot(toX - x, toY - y) >= 4);
        const { editor, hand, drawn, selected, store } = drawing("r");
        hand.drag([x, y], [toX, toY]);
        const [w, h] = [Math.max(1, Math.abs(toX - x)), Math.max(1, Math.abs(toY - y))];
        expect(box(drawn())).toEqual([toX < x ? x - w : x, toY < y ? y - h : y, w, h]);
        expect([editor.tool, selected()]).toEqual(["select", ["new-1"]]);
        editor.undo();
        expect([store.size, editor.history.canUndo]).toEqual([0, false]);
      }),
    );
  });

  test("is square with Shift, and about its press with Alt, both held at any time", () => {
    const { hand, drawn } = drawing("r");
    hand.press(200, 200);
    hand.move(260, 180);
    expect(box(drawn())).toEqual([200, 180, 60, 20]);
    hand.key("Shift", { shift: true });
    expect(box(drawn())).toEqual([200, 140, 60, 60]);
    hand.move(260, 180, { alt: true });
    expect(box(drawn())).toEqual([140, 180, 120, 40]);
  });

  test("takes the look chosen, or a width that suits the zoom", () => {
    const { hand, drawn } = drawing("o");
    hand.drag([0, 0], [50, 50]);
    expect(drawn()).toMatchObject({ shape: "ellipse", fill: "#00ff00", width: 4 });
    expect([4, 1, 0.5, 0.1, 0.02, 0.001].map(widthAt)).toEqual([
      {},
      { width: 2 },
      { width: 4 },
      { width: 2, unit: 8 },
      { width: 2, unit: 64 },
      { width: 4, unit: 64 },
    ]);
  });

  test("is put down about a click, one size on screen at any zoom", () => {
    const { editor, hand, drawn } = drawing("r");
    editor.look({ x: 0, y: 0, zoom: 0.5 });
    hand.click(100, 100);
    expect(box(drawn())).toEqual([100, 100, 200, 200]);
    expect(editor.tool).toBe("select");
  });

  test("is dropped where a constraint says, drawn or clicked", () => {
    const home: Constraint = ({ ids }, editor) => ({
      drop: () => editor.write(editor.board.items(ids).map((item) => ({ ...item, parentId: "s" }))),
    });
    const { store, hand } = drawing("r", [home]);
    hand.click(100, 100);
    hand.key("r");
    hand.drag([300, 300], [400, 400]);
    expect([...store.values()].map(({ parentId }) => parentId)).toEqual(["s", "s"]);
  });

  test("leaves nothing by Escape, nor when the hand comes back to its press", () => {
    const { store, editor, hand } = drawing("r");
    hand.press(100, 100);
    hand.move(200, 200);
    hand.key("Escape");
    expect([store.size, editor.tool, editor.history.canUndo]).toEqual([0, "rectangle", false]);
    hand.drag([100, 100], [100, 100]);
    hand.rest();
    hand.press(100, 100);
    hand.move(200, 200);
    hand.move(100, 100);
    hand.release(100, 100);
    expect(store.get("new-3")).toBeUndefined();
  });

  test("lines its corner up by the constraints, but for a square", () => {
    const snap: Constraint = ({ kind }) => ({
      adjust: (delta, boxAt) =>
        kind === "point" && Math.abs(boxAt(delta).x - 300) < 8
          ? {
              delta: { ...delta, x: 200 },
              guides: [{ from: { x: 300, y: 0 }, to: { x: 300, y: 9 } }],
            }
          : null,
    });
    const { editor, hand, drawn } = drawing("r", [snap]);
    hand.press(100, 100);
    hand.move(295, 150);
    expect(box(drawn())).toEqual([100, 100, 200, 50]);
    expect(editor.interaction.guides).toHaveLength(1);
    hand.move(295, 150, { shift: true });
    expect(box(drawn())).toEqual([100, 100, 195, 195]);
    expect(editor.interaction.guides).toHaveLength(0);
  });
});

test("a line goes from the press to the pointer, with no head, and by 15° with Shift", () => {
  const { hand, drawn, selected } = drawing("l");
  hand.press(100, 100);
  hand.move(40, 130);
  expect(drawn()).toMatchObject({
    ...{ kind: "arrow", head: "none", x: 100, y: 100, w: 60, h: 30 },
    points: [
      { x: 0, y: 0 },
      { x: -60, y: 30 },
    ],
  });
  hand.move(200, 104, { shift: true });
  expect(drawn()).toMatchObject({
    points: [
      { x: 0, y: 0 },
      { x: 100.1, y: 0 },
    ],
    h: 0,
  });
  hand.release(200, 104, { shift: true });
  expect(selected()).toEqual(["new-1"]);
});
