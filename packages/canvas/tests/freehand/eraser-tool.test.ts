import { describe, expect, test } from "bun:test";
import { EraserTool } from "../../src/freehand/eraser-tool";
import type { BoardItem } from "../../src/model/board-item";
import { SelectTool } from "../../src/tools/select-tool";
import { arrow, place, realBoard, screen, section, setUp, shape, snapshot } from "../tools/boards";

const erasing = (items: readonly BoardItem[]) => {
  const all = setUp(items, { tools: [new SelectTool(), new EraserTool()] });
  all.hand.key("e");
  return { ...all, left: () => [...all.store.values()].map(({ id }) => id).sort() };
};
const line = (id: string, x: number, more = {}) =>
  arrow(id, { x, y: 0 }, { x: 0, y: 200 }, { head: "none", ...more });

describe("the eraser", () => {
  test("takes each line it goes over, however fast, shown first and taken in one step", () => {
    const { store, editor, hand, left } = erasing([line("a", 100), line("b", 500), line("c", 900)]);
    const before = snapshot(store);
    hand.press(50, 100);
    hand.move(700, 110);
    expect(left()).toEqual(["a", "b", "c"]);
    expect(editor.interaction.hovered?.bounds).toEqual({ x: 100, y: 0, w: 400, h: 200 });
    hand.release(700, 110);
    expect(left()).toEqual(["c"]);
    expect([editor.tool, editor.interaction.hovered]).toEqual(["eraser", null]);
    editor.undo();
    expect(snapshot(store)).toEqual(before);
  });

  test("gives all back by Escape", () => {
    const { editor, hand, left } = erasing([line("a", 100)]);
    hand.press(50, 100);
    hand.move(200, 100);
    hand.key("Escape");
    expect([left(), editor.history.canUndo, editor.interaction.hovered]).toEqual([
      ["a"],
      false,
      null,
    ]);
  });

  test("leaves the card it is on, until it goes over its edge; a click takes it", () => {
    const board = [shape("card", place(0, 0, 400, 200)), line("a", 100), line("b", 300)];
    const { hand, left, editor } = erasing(board);
    hand.drag([50, 100], [200, 100]);
    expect(left()).toEqual(["b", "card"]);
    hand.move(200, 50);
    expect(editor.interaction.hovered?.bounds).toEqual({ x: 0, y: 0, w: 400, h: 200 });
    hand.drag([350, 100], [450, 100]);
    expect(left()).toEqual(["b"]);
    editor.undo();
    hand.click(200, 50);
    expect(left()).toEqual(["b"]);
  });

  test("goes by screens, sections, pictures and what is locked", () => {
    const picture: BoardItem = {
      ...{ id: "photo", typeName: "object", kind: "image", fileKey: "k" },
      ...{ color: null, parentId: null, ...place(300, 50) },
    };
    const board = [
      section("s", place(0, 0, 250, 250)),
      screen("in", place(20, 20), { parentId: "s" }),
      picture,
      line("held", 500, { locked: true }),
    ];
    const { hand, left, editor } = erasing(board);
    hand.drag([5, 100], [700, 100]);
    hand.click(350, 100);
    expect(left()).toEqual(["held", "in", "photo", "s"]);
    expect(editor.history.canUndo).toBe(false);
  });

  test("takes a group whole, and a wide line by all its width", () => {
    const board = [
      shape("box", place(0, 0), { group: ["n"] }),
      shape("words", place(20, 20, 20, 20), { group: ["n"] }),
      line("wide", 600, { width: 4, unit: 64 }),
    ];
    const { hand, left } = erasing(board);
    hand.drag([-50, 90], [50, 90]);
    expect(left()).toEqual(["wide"]);
    hand.click(720, 100);
    expect(left()).toEqual([]);
  });

  test("looks only about the hand on a board of 2,400 items", () => {
    const { editor, hand } = erasing(realBoard());
    let asked = 0;
    const { board } = editor;
    const geometry = board.geometry.bind(board);
    board.geometry = (item) => {
      asked++;
      return geometry(item);
    };
    board.near({ x: 0, y: 0, w: 1, h: 1 });
    asked = 0;
    hand.press(300, 800);
    for (let x = 300; x < 700; x += 10) hand.move(x, 800);
    expect(asked / 40).toBeLessThan(20);
  });
});
