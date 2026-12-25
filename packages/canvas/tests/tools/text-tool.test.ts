import { expect, test } from "bun:test";
import type { Point } from "../../src/geometry/bounds";
import type { BoardItem } from "../../src/model/board-item";
import { SelectTool } from "../../src/tools/select-tool";
import { TextTool } from "../../src/tools/text-tool";
import { arrow, place, screen, section, setUp, shape } from "./boards";

function open(items: readonly BoardItem[]) {
  const written: Point[] = [];
  const opened: string[] = [];
  const write = (at: Point) => written.push(at);
  const board = setUp(items, {
    tools: [new SelectTool(write), new TextTool(write)],
    onOpen: ({ id }, byName) => opened.push(byName ? `${id} by its name` : id),
  });
  return { ...board, written, opened };
}
const note = (id: string, at: ReturnType<typeof place>, more = {}): BoardItem => ({
  ...{ id, typeName: "object", kind: "note", text: "words", color: null, parentId: null },
  ...at,
  ...more,
});

test("the text tool writes where it is pressed, once, and gives the hand back", () => {
  const { editor, hand, written, opened } = open([
    section("s", place(0, 0, 600, 600)),
    screen("page", place(700, 0)),
  ]);
  editor.take("text");
  hand.click(300, 200);
  expect([written, editor.tool]).toEqual([[{ x: 300, y: 200 }], "select"]);
  hand.key("t");
  hand.drag([750, 50], [900, 90]);
  expect(written.at(-1)).toEqual({ x: 750, y: 50 });
  expect([opened, editor.tool]).toEqual([[], "select"]);
});

test("Enter writes in the middle of the view, or the words of what is there", () => {
  const { hand, written, opened } = open([shape("there", place(1950, 1950))]);
  hand.key("t");
  hand.key("Enter");
  expect([written, opened]).toEqual([[], ["there"]]);
  hand.key("Delete");
  hand.key("t");
  hand.key("Enter");
  expect(written).toEqual([{ x: 2000, y: 2000 }]);
});

test("pressed on a text, a shape or an arrow, it writes their words", () => {
  const { editor, hand, written, opened, selected } = open([
    shape("filled", place(0, 0)),
    shape("hollow", place(200, 0), { fill: undefined }),
    note("n", place(400, 0)),
    arrow("line", { x: 600, y: 50 }, { x: 100, y: 0 }),
  ]);
  for (const [x, id] of [
    [50, "filled"],
    [250, "hollow"],
    [450, "n"],
    [650, "line"],
  ] as const) {
    editor.take("text");
    hand.click(x, 50);
    expect([opened.at(-1), selected()]).toEqual([id, [id]]);
  }
  expect(written).toEqual([]);
});

test("two presses on the bare board, or on a section's ground, begin a text", () => {
  const { editor, hand, written, opened } = open([section("s", place(0, 0, 600, 600))]);
  hand.double(800, 100);
  hand.double(300, 300);
  expect(written).toEqual([
    { x: 800, y: 100 },
    { x: 300, y: 300 },
  ]);
  expect(opened).toEqual([]);
  editor.select([]);
  hand.rest();
  const named = { named: "s" };
  hand.click(10, -20, named);
  hand.press(10, -20, named);
  hand.release(10, -20, named);
  expect(opened).toEqual(["s by its name"]);
});

test("a card made of a shape and a text is written on at once, by two presses or by Enter", () => {
  const { editor, hand, opened } = open([
    shape("box", place(0, 0), { group: ["g"] }),
    note("words", place(10, 10, 50, 20), { group: ["g"] }),
  ]);
  hand.double(80, 80);
  expect(opened).toEqual(["words"]);
  editor.select(["box", "words"]);
  hand.key("Enter");
  expect(opened).toEqual(["words", "words"]);
});

test("a text turns, and is no size but its words': alone it has no handle, with others it goes along", () => {
  const { store, editor, hand } = open([note("n", place(0, 0)), shape("box", place(300, 0))]);
  const sizeOf = (id: string) => [store.get(id)?.w, store.get(id)?.h];
  editor.select(["n"]);
  expect(editor.interaction.selection?.resizes).toBe(false);
  hand.move(100, 100);
  expect(editor.cursor.kind).toBe("default");
  hand.key("ArrowRight", { command: true });
  expect(sizeOf("n")).toEqual([100, 100]);
  hand.drag([110, 110], [-10, 110], { shift: true });
  expect(store.get("n")).toMatchObject({ angle: 90, w: 100, h: 100 });
  editor.undo();
  editor.select(["n", "box"]);
  hand.drag([400, 100], [800, 200]);
  expect([sizeOf("n"), sizeOf("box")]).toEqual([
    [100, 100],
    [200, 200],
  ]);
});
