import { describe, expect, test } from "bun:test";
import { ArrowTool, handlesOf, withArrows } from "../../src/arrows/arrow-tool";
import { Arrows, placed } from "../../src/arrows/arrows";
import type { Arrow, BoardItem } from "../../src/model/board-item";
import { RecordStore } from "../../src/model/record-store";
import { SelectTool } from "../../src/tools/select-tool";
import { arrow, place, screen, section, setUp, shape, snapshot } from "../tools/boards";

function open(items: readonly BoardItem[], look: Partial<Arrow> = {}) {
  const store = new RecordStore<BoardItem>();
  store.transact(() => store.put(items), "remote");
  const arrows = new Arrows(store, () => ({ w: 60, h: 20 }));
  const opened: string[] = [];
  const board = setUp([], {
    store,
    tools: [withArrows(new SelectTool(), arrows), new ArrowTool(() => look)],
    followers: [arrows.follow],
    outlines: [arrows.outline],
    onOpen: ({ id }) => opened.push(id),
  });
  const at = (id: string) => store.get(id) as Arrow;
  const through = (id: string) => placed(at(id)).map(({ x, y }) => [Math.round(x), Math.round(y)]);
  const spans = (id: string) =>
    arrows.path(at(id)).spans.map((span) => span.map(({ x, y }) => [Math.round(x), Math.round(y)]));
  return { ...board, store, arrows, opened, at, through, spans };
}

const a = shape("a", place(0, 0));
const b = shape("b", place(300, 0));

describe("the tool that draws arrows", () => {
  test("ties each end to what it is on, in one step, then hands over", () => {
    const { store, editor, hand, selected, at, through } = open([a, b]);
    hand.key("a");
    hand.press(20, 80);
    hand.move(200, 80);
    expect(at("new-1")).toMatchObject({ fromId: "a", toId: null });
    hand.move(350, 30);
    expect(editor.interaction.hovered).not.toBeNull();
    hand.release(350, 30);
    expect(at("new-1")).toMatchObject({ fromId: "a", toId: "b" });
    expect(through("new-1")).toEqual([
      [104, 50],
      [296, 50],
    ]);
    expect([editor.tool, selected()]).toEqual(["select", ["new-1"]]);
    editor.undo();
    expect(Object.keys(snapshot(store))).toEqual(["a", "b"]);
    expect(editor.history.canUndo).toBe(false);
  });

  test("points at a place of what is large, at the whole of what is small, never at bare ground", () => {
    const { hand, at, through } = open([
      a,
      screen("s", place(300, 0, 400, 800)),
      section("z", place(1000, 0, 800, 800)),
    ]);
    hand.key("a");
    hand.drag([50, 50], [400, 300]);
    expect(at("new-1").toId).toBe("s");
    expect(through("new-1")[1]).toEqual([400, 300]);
    hand.key("a");
    hand.drag([50, 50], [1400, 300]);
    expect(at("new-2").toId).toBeNull();
    hand.key("a");
    hand.drag([50, 50], [1001, 300]);
    expect(at("new-3").toId).toBe("z");
    hand.key("a");
    hand.drag([50, 50], [400, 300], { command: true });
    expect(at("new-4")).toMatchObject({ fromId: null, toId: null });
  });

  test("a shape with no fill gives way to what shows through it", () => {
    const { fill: _, ...hollow } = shape("h", place(280, -20, 140, 140));
    const { hand, at } = open([a, b, hollow]);
    hand.key("a");
    hand.drag([50, 50], [350, 50]);
    expect(at("new-1").toId).toBe("b");
    hand.key("a");
    hand.drag([50, 50], [290, 50]);
    expect(at("new-2").toId).toBe("h");
  });

  test("Escape leaves nothing of it", () => {
    const { store, hand } = open([a, b], { route: "elbow" });
    hand.key("a");
    hand.press(50, 50);
    hand.move(350, 50);
    hand.key("Escape");
    expect(Object.keys(snapshot(store))).toEqual(["a", "b"]);
  });
});

describe("an arrow selected alone", () => {
  const tied = arrow("c", { x: 104, y: 50 }, { x: 192, y: 0 }, { fromId: "a", toId: "b" });

  test("is untied and tied again by an end", () => {
    const { hand, editor, at, through } = open([a, b, shape("d", place(300, 300)), tied]);
    editor.select(["c"]);
    hand.drag([296, 50], [200, 200]);
    expect(at("c")).toMatchObject({ fromId: "a", toId: null });
    expect(through("c")[1]).toEqual([200, 200]);
    hand.drag([200, 200], [350, 350]);
    expect(at("c").toId).toBe("d");
  });

  test("bends by its middle, and is straight again once the bend is back in line", () => {
    const { hand, editor, through, opened } = open([a, b, tied]);
    editor.select(["c"]);
    hand.drag([200, 50], [200, 150]);
    expect(through("c")).toHaveLength(3);
    expect(through("c")[1]).toEqual([200, 150]);
    hand.double(200, 150);
    expect(through("c")).toHaveLength(2);
    hand.double(200, 50);
    expect(opened).toEqual(["c"]);
    hand.drag([200, 50], [200, 150]);
    hand.drag([200, 150], [200, 52]);
    expect(through("c")).toEqual([
      [104, 50],
      [296, 50],
    ]);
  });

  test("an elbow's side stays where a hand slid it, its ends free to go", () => {
    const { store, hand, editor, spans, at } = open([a, shape("b", place(300, 200))]);
    editor.step(() => editor.write([{ ...tied, route: "elbow" }]));
    editor.select(["c"]);
    const middle = spans("c").findIndex(([from, to]) => from?.[0] === to?.[0]);
    const [x = 0] = spans("c")[middle]?.[0] ?? [];
    const y = 150;
    hand.drag([x, y], [x + 40, y]);
    const slid = () => spans("c").some(([from, to]) => from?.[0] === x + 40 && to?.[0] === x + 40);
    expect(slid()).toBe(true);
    editor.step(() => editor.write([{ ...(store.get("b") as BoardItem), y: 400 }]));
    expect(slid()).toBe(true);
    expect(at("c")).toMatchObject({ fromId: "a", toId: "b" });
    hand.double(x + 40, 250);
    expect(slid()).toBe(false);
  });

  test("every side of an elbow slides, those at its ends too", () => {
    for (const index of [0, 1, 2]) {
      const { hand, editor, spans } = open([a, shape("b", place(500, 300))]);
      editor.step(() => editor.write([{ ...tied, route: "elbow" }]));
      editor.select(["c"]);
      const [from = [], to = []] = spans("c")[index] ?? [];
      const level = from[1] === to[1];
      const at = [
        ((from[0] ?? 0) + (to[0] ?? 0)) / 2,
        ((from[1] ?? 0) + (to[1] ?? 0)) / 2,
      ] as const;
      hand.drag([...at], level ? [at[0], at[1] - 30] : [at[0] - 30, at[1]]);
      const line = level ? at[1] - 30 : at[0] - 30;
      const there = spans("c").some((span) => span.every((p) => p[level ? 1 : 0] === line));
      expect(there).toBe(true);
    }
  });

  test("its words slide along it, and stop at its middle", () => {
    const { hand, editor, at } = open([a, b, { ...tied, label: { text: "oui", at: 0.2 } }]);
    editor.select(["c"]);
    hand.drag([142, 58], [280, 58]);
    expect(at("c").label?.at).toBeCloseTo(0.917, 2);
    hand.drag([270, 58], [201, 58]);
    expect(at("c").label).toEqual({ text: "oui" });
  });

  test("its words are taken where they stand, and it bends beside them", () => {
    for (const route of [undefined, "elbow"] as const) {
      const { arrows, hand, editor, at } = open([a, b, { ...tied, route, label: { text: "oui" } }]);
      editor.select(["c"]);
      const spans = handlesOf(at("c"), arrows, 1).filter(({ kind }) => kind === "span");
      expect(spans.map((one) => Math.round(one.at.x))).toEqual([239]);
      hand.drag([200, 50], [280, 50]);
      expect(at("c").points.length).toBe(2);
      expect(at("c").label?.at).toBeCloseTo(0.917, 2);
    }
  });

  test("wears handles at its ends, at its bends and between them; none for a locked one", () => {
    const { arrows, editor, hand, at, store } = open([a, b, tied]);
    expect(handlesOf(at("c"), arrows, 1).map(({ kind }) => kind)).toEqual(["from", "to", "span"]);
    expect(handlesOf(at("c"), arrows, 0.1).map(({ kind }) => kind)).toEqual(["from", "to"]);
    editor.step(() => editor.write([{ ...at("c"), locked: true }]));
    editor.select(["c"]);
    const was = store.get("c");
    hand.drag([296, 50], [200, 200]);
    expect(store.get("c")).toEqual(was);
  });
});
