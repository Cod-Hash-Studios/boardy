import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { holdingKeys } from "../../src/frames/commands";
import { landing, settleCommands } from "../../src/frames/homes";
import { SectionTool } from "../../src/frames/section-tool";
import type { BoardItem } from "../../src/model/board-item";
import type { RecordStore } from "../../src/model/record-store";
import { SelectTool } from "../../src/tools/select-tool";
import { arrow, place, realBoard, screen, section, setUp, shape, snapshot } from "../tools/boards";

const names = { zone: "Zone", section: "Section" };

function framed(items: readonly BoardItem[]) {
  const set = setUp(items, {
    tools: [new SelectTool(), new SectionTool(names)],
    constraints: [landing],
    bindings: holdingKeys,
  });
  settleCommands(set.editor);
  return { ...set, holder: (id: string) => set.store.get(id)?.parentId };
}

const zone = section("zone", place(0, 0, 1000, 1000));
const inner = section("inner", place(100, 100, 400, 400), { parentId: "zone" });
const deep = section("deep", place(150, 150, 300, 300), { parentId: "inner" });

/** Chains from an item to the page, which a loop would never end. */
function isTree(store: RecordStore<BoardItem>): boolean {
  return [...store.values()].every((item) => {
    const seen = new Set([item.id]);
    for (let at = item.parentId; at !== null; at = store.get(at)?.parentId ?? null) {
      if (seen.has(at) || !store.get(at)) return false;
      seen.add(at);
    }
    return true;
  });
}

describe("what is dropped", () => {
  test("goes into the deepest section under its middle, and out again, each one step", () => {
    const { editor, hand, holder } = framed([zone, inner, deep, screen("s", place(2000, 0))]);
    hand.drag([2050, 50], [300, 300]);
    expect(holder("s")).toBe("deep");
    hand.drag([300, 300], [900, 900]);
    expect(holder("s")).toBe("zone");
    hand.drag([900, 900], [1500, 1500]);
    expect(holder("s")).toBe(null);
    editor.undo();
    expect(holder("s")).toBe("zone");
    editor.undo();
    editor.undo();
    expect([holder("s"), editor.history.canUndo]).toEqual([null, false]);
  });

  test("shows the section it would go into, not the one it is in", () => {
    const { editor, hand } = framed([
      zone,
      inner,
      screen("s", place(600, 600), { parentId: "zone" }),
    ]);
    hand.press(650, 650);
    hand.move(700, 700);
    expect(editor.interaction.hovered).toBe(null);
    hand.move(300, 300);
    expect(editor.interaction.hovered?.bounds).toEqual(place(100, 100, 400, 400));
    hand.key("Escape");
    expect(editor.interaction.hovered?.bounds).not.toEqual(place(100, 100, 400, 400));
    expect(editor.board.heldBy("inner").size).toBe(0);
  });

  test("shows the section someone else moves under the hand, and one far from where it was taken", () => {
    const far = section("far", place(-9000, 0, 1000, 1000));
    const { editor, store, hand } = framed([zone, far, screen("s", place(4000, 0))]);
    const shown = () => editor.interaction.hovered?.bounds.x;
    hand.press(4050, 50);
    hand.move(3000, 1500);
    hand.move(1500, 1500);
    expect(shown()).toBeUndefined();
    store.transact(() => store.put([{ ...zone, x: 1000, y: 1000 }]), "remote");
    hand.move(1510, 1500);
    expect(shown()).toBe(1000);
    hand.move(-8500, 500);
    expect(shown()).toBe(-9000);
  });

  test("a section takes along all it holds, and never goes into what it holds", () => {
    const { store, editor, hand, holder } = framed([
      zone,
      inner,
      deep,
      shape("note", place(200, 200), { parentId: "deep" }),
      section("other", place(2000, 0, 1500, 1500)),
    ]);
    editor.select(["inner"]);
    hand.drag([120, 120], [2320, 120], { named: "inner" });
    expect(holder("inner")).toBe("other");
    expect(holder("deep")).toBe("inner");
    expect(store.get("note")).toMatchObject({ x: 2400, y: 200, parentId: "deep" });
  });

  test("stops at the last section that has room for the levels it brings", () => {
    const nested = [0, 1, 2, 3, 4].map((n) =>
      section(`n${n}`, place(n * 20, n * 20, 1000 - n * 40, 1000 - n * 40), {
        parentId: n === 0 ? null : `n${n - 1}`,
      }),
    );
    const { hand, holder } = framed([
      ...nested,
      section("a", place(2000, 0, 200, 200)),
      section("b", place(2020, 20, 100, 100), { parentId: "a" }),
      screen("s", place(3000, 0)),
    ]);
    hand.drag([2000, 100], [400, 500]);
    expect([holder("a"), holder("b")]).toEqual(["n2", "a"]);
    hand.drag([3050, 50], [800, 800]);
    expect(holder("s")).toBe("n4");
  });

  test("a line belongs where it lies whole, and what is drawn round a section is not in it", () => {
    const { hand, holder, editor } = framed([
      zone,
      inner,
      arrow("line", { x: 2000, y: 0 }, { x: 300, y: 0 }),
      shape("round", place(2000, 2000, 600, 600)),
    ]);
    hand.drag([2100, 0], [450, 300]);
    expect(holder("line")).toBe("zone");
    editor.select(["round"]);
    hand.drag([2300, 2300], [300, 300]);
    expect(holder("round")).toBe("zone");
  });

  test("a locked section takes nothing in, what is about it does", () => {
    const { hand, holder } = framed([
      zone,
      { ...inner, locked: true },
      screen("s", place(2000, 0)),
    ]);
    hand.drag([2050, 50], [300, 300]);
    expect(holder("s")).toBe("zone");
  });

  test("a group goes as one, and one of it alone stays with the others", () => {
    const { hand, holder } = framed([
      zone,
      shape("a", place(2000, 0), { group: ["g"] }),
      shape("b", place(2150, 0), { group: ["g"] }),
    ]);
    // `b` alone would be past the edge.
    hand.drag([2050, 50], [930, 500]);
    expect([holder("a"), holder("b")]).toEqual([null, null]);
    hand.drag([930, 500], [830, 500]);
    expect([holder("a"), holder("b")]).toEqual(["zone", "zone"]);
    hand.drag([830, 500], [1830, 1500], { command: true });
    expect([holder("a"), holder("b")]).toEqual([null, null]);
  });

  test("a copy, the arrow keys and a command settle too, in their own step", () => {
    const { store, editor, hand, holder } = framed([
      zone,
      screen("s", place(880, 500), { parentId: "zone" }),
    ]);
    editor.select(["s"]);
    for (let n = 0; n < 8; n++) hand.key("ArrowRight", { shift: true, repeat: n > 0 });
    expect(holder("s")).toBe(null);
    editor.undo();
    expect(store.get("s")).toMatchObject({ x: 880, parentId: "zone" });
    editor.select(["s"]);
    hand.key("d", { command: true });
    expect(holder("new-1")).toBe(null);
    editor.undo();
    expect(store.size).toBe(2);
  });

  test("a rename or a resize takes nothing out of its section", () => {
    const { editor, holder } = framed([zone, screen("s", place(980, 0), { parentId: "zone" })]);
    editor.step(() => editor.write([screen("s", place(980, 0, 200, 200), { parentId: "zone" })]));
    expect(holder("s")).toBe("zone");
  });
});

describe("the section tool", () => {
  test("draws a zone round what lies on the page, then a section in it", () => {
    const { store, editor, hand, holder, selected } = framed([
      screen("s", place(200, 200)),
      section("small", place(400, 400, 200, 200)),
      screen("in", place(420, 420), { parentId: "small" }),
      screen("out", place(950, 950)),
    ]);
    hand.key("f");
    hand.drag([0, 0], [960, 960]);
    expect(editor.tool).toBe("select");
    expect(selected()).toEqual(["new-1"]);
    expect(store.get("new-1")).toMatchObject({ ...place(0, 0, 960, 960), name: "Zone" });
    expect(["s", "small", "in", "out"].map(holder)).toEqual(["new-1", "new-1", "small", null]);
    hand.key("f");
    hand.drag([350, 350], [150, 150]);
    expect(store.get("new-2")).toMatchObject({
      name: "Section",
      parentId: "new-1",
      x: 150,
      w: 200,
    });
    expect(holder("s")).toBe("new-2");
    editor.undo();
    editor.undo();
    expect([store.size, holder("s"), holder("small")]).toEqual([4, null, null]);
  });
});

test("whatever is dragged where, the board stays a tree, nothing is lost and undo gives it back", () => {
  const start = [
    zone,
    inner,
    deep,
    section("far", place(1200, 0, 800, 800)),
    section("in-far", place(1300, 100, 500, 500), { parentId: "far" }),
    screen("s", place(200, 200), { parentId: "deep" }),
    shape("a", place(1400, 200), { parentId: "in-far", group: ["g"] }),
    shape("b", place(1550, 200), { parentId: "in-far", group: ["g"] }),
    arrow("line", { x: 600, y: 600 }, { x: 80, y: 40 }),
  ];
  const drag = fc.record({
    ids: fc.uniqueArray(fc.constantFrom(...start.map(({ id }) => id)), {
      minLength: 1,
      maxLength: 3,
    }),
    x: fc.integer({ min: -1500, max: 1500 }),
    y: fc.integer({ min: -800, max: 800 }),
  });
  fc.assert(
    fc.property(fc.array(drag, { minLength: 1, maxLength: 6 }), (drags) => {
      const { store, editor, hand } = framed(start);
      const before = snapshot(store);
      for (const { ids, x, y } of drags) {
        editor.select(editor.board.roots(new Set(ids)));
        const [first] = editor.selected();
        if (!first) continue;
        const was = snapshot(store);
        const { bounds } = editor.board.geometry(first);
        const from = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
        // Named, the press is for the item whatever lies over it.
        hand.drag([from.x, from.y], [from.x + x, from.y + y], { named: first.id });
        const all = editor.board.withHeld(editor.selection.ids);
        expect(isTree(store)).toBe(true);
        expect(store.size).toBe(start.length);
        for (const item of store.values()) {
          if (!all.has(item.id)) expect(item).toEqual(was[item.id] as BoardItem);
        }
      }
      while (editor.history.canUndo) editor.undo();
      expect(snapshot(store)).toEqual(before);
    }),
  );
});

test("a move looks at no more than what lies under it, on a real board", () => {
  const { editor, hand } = framed(realBoard());
  const { board } = editor;
  let looked = 0;
  const near = board.near.bind(board);
  board.near = (box) => {
    const found = near(box);
    looked = Math.max(looked, found.length);
    return found;
  };
  editor.select(["z0"]);
  hand.press(500, 0, { named: "z0" });
  hand.move(520, 20);
  looked = 0;
  for (let n = 0; n < 50; n++) hand.move(520 + n * 100, 20 + n * 50);
  // The zone moved, and what stands on one point of the board.
  expect(looked).toBeLessThan(12);
  hand.key("Escape");
  expect(board.get("z0")).toMatchObject({ x: 0, y: 0 });
});
