import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import type { BoardItem } from "../../src/model/board-item";
import { arrow, place, realBoard, screen, section, setUp, shape, snapshot } from "./boards";

const at = (item: BoardItem | undefined) => item && [item.x, item.y, item.w, item.h];
const a = shape("a", place(100, 100));
const b = shape("b", place(300, 100));
const c = shape("c", place(500, 100));

describe("selecting", () => {
  test("the outline under a still pointer goes with its item, and follows it", () => {
    const { store, editor, hand, theirs } = setUp([a, b]);
    const outlined = () => editor.interaction.hovered?.bounds ?? null;
    hand.move(150, 150);
    expect(outlined()).toEqual(place(100, 100));
    // Another person moves it, then takes it away: the pointer has not moved.
    theirs({ ...a, x: 120 });
    expect(outlined()).toEqual(place(120, 100));
    store.transact(() => store.remove(["a"]), "remote");
    expect(outlined()).toBeNull();
  });

  test("a click takes one, Shift adds and takes out, the bare board lets go", () => {
    const { hand, selected } = setUp([a, b, c]);
    hand.click(150, 150);
    hand.click(350, 150, { shift: true });
    expect(selected()).toEqual(["a", "b"]);
    hand.click(150, 150, { shift: true });
    expect(selected()).toEqual(["b"]);
    hand.click(900, 900, { shift: true });
    expect(selected()).toEqual(["b"]);
    hand.click(900, 900);
    expect(selected()).toEqual([]);
  });

  test("a click on one of several keeps it alone, a drag of it moves them all", () => {
    const { store, editor, hand, selected } = setUp([a, b]);
    editor.select(["a", "b"]);
    hand.drag([150, 150], [150, 170]);
    expect([store.get("a")?.y, store.get("b")?.y]).toEqual([120, 120]);
    hand.click(150, 150);
    expect(selected()).toEqual(["a"]);
  });

  test("a group is one; a double press goes in it, level by level, ⌘ straight to the item", () => {
    const opened: string[] = [];
    const { editor, hand, selected } = setUp(
      [
        { ...a, group: ["in", "out"] },
        { ...b, group: ["in", "out"] },
        { ...c, group: ["out"] },
      ],
      { onOpen: ({ id }) => opened.push(id) },
    );
    hand.click(150, 150);
    expect(selected()).toEqual(["a", "b", "c"]);
    hand.double(150, 150);
    expect([selected(), editor.selection.entered]).toEqual([["a", "b"], "out"]);
    hand.double(150, 150);
    expect([selected(), editor.selection.entered]).toEqual([["a"], "in"]);
    expect(opened).toEqual([]);
    hand.double(150, 150);
    expect(opened).toEqual(["a"]);
    hand.key("Escape");
    expect([selected(), editor.selection.entered]).toEqual([["a", "b"], "out"]);
    hand.key("Escape");
    expect([selected(), editor.selection.entered]).toEqual([["a", "b", "c"], null]);
    hand.click(350, 150, { command: true });
    expect(selected()).toEqual(["b"]);
  });

  test("what is locked is passed through, and so is what a locked section holds", () => {
    const { hand, selected } = setUp([
      section("s", place(0, 0, 400, 400), { locked: true }),
      screen("in", place(20, 20, 300, 300), { parentId: "s" }),
      shape("under", place(500, 0)),
      shape("over", place(500, 0, 90, 90), { locked: true }),
    ]);
    hand.click(100, 100);
    expect(selected()).toEqual([]);
    hand.click(540, 40);
    expect(selected()).toEqual(["under"]);
    hand.drag([0, 0], [900, 900]);
    expect(selected()).toEqual(["under"]);
  });

  test("inside an unfilled shape the press is the screen's; over the bare board, the shape's", () => {
    const { hand, selected } = setUp([
      screen("page", place(100, 100, 100, 100)),
      shape("frame", place(50, 50, 300, 300), { fill: undefined }),
    ]);
    hand.click(150, 150);
    expect(selected()).toEqual(["page"]);
    hand.click(300, 300);
    expect(selected()).toEqual(["frame"]);
    hand.click(52, 120);
    expect(selected()).toEqual(["frame"]);
  });

  test("a section: a click on its ground takes it, a drag from there takes what it holds", () => {
    const { store, hand, selected } = setUp([
      section("s", place(0, 0, 600, 600)),
      screen("in", place(200, 200), { parentId: "s" }),
    ]);
    hand.drag([50, 50], [400, 400]);
    expect(selected()).toEqual(["in"]);
    hand.click(50, 50);
    expect(selected()).toEqual(["s"]);
    hand.drag([50, 50], [80, 50]);
    expect([store.get("s")?.x, store.get("in")?.x]).toEqual([30, 230]);
    hand.click(900, 900);
    hand.drag([50, 50], [90, 50], { named: "s" });
    expect(store.get("s")?.x).toBe(70);
  });

  test("a section selected with what it holds moves it once", () => {
    const { store, editor, hand } = setUp([
      section("s", place(0, 0, 600, 600)),
      screen("in", place(200, 200), { parentId: "s" }),
    ]);
    editor.select(["s", "in"]);
    hand.drag([250, 250], [260, 250]);
    expect([store.get("s")?.x, store.get("in")?.x]).toEqual([10, 210]);
  });

  test("a lasso takes what it goes round or over, a section only whole", () => {
    const { editor, hand, selected } = setUp([a, b, c, section("s", place(0, 0, 420, 300))]);
    editor.take("lasso");
    hand.rest();
    hand.press(90, 90);
    for (const [x, y] of [
      [210, 90],
      [310, 150],
      [210, 210],
      [90, 210],
    ] as const)
      hand.move(x, y);
    expect(selected()).toEqual(["a", "b"]);
    hand.release(90, 210);
    expect(selected()).toEqual(["a", "b"]);
  });

  test("what a lasso took answers the keys as any selection, the lasso still in hand", () => {
    const { store, editor, hand } = setUp([
      shape("a", place(100, 100)),
      shape("b", place(300, 100)),
    ]);
    editor.take("lasso");
    editor.select(["a"]);
    hand.key("ArrowRight");
    expect(store.get("a")?.x).toBe(101);
    hand.key("a", { command: true });
    expect([...editor.selection.ids]).toEqual(["a", "b"]);
    hand.key("Delete");
    expect([store.size, editor.tool]).toEqual([0, "lasso"]);
  });

  test("a lasso drawn as a box takes what a marquee of that box takes", () => {
    const small = fc.record({
      x: fc.integer({ min: 0, max: 500 }),
      y: fc.integer({ min: 0, max: 500 }),
      w: fc.integer({ min: 10, max: 120 }),
      h: fc.integer({ min: 10, max: 120 }),
    });
    fc.assert(
      fc.property(fc.array(small, { maxLength: 12 }), small, (boxes, drawn) => {
        const items = boxes.map((one, n) =>
          n % 4 === 3 ? section(`${n}`, one) : shape(`${n}`, one, { angle: n * 20 }),
        );
        // Between whole pixels, so that no side is only touched.
        const [x, y] = [drawn.x + 0.5, drawn.y + 0.5];
        const [right, bottom] = [x + drawn.w, y + drawn.h];
        const { editor, hand, selected } = setUp(items);
        const inBox = editor.board.inside({ ...drawn, x, y }).map(({ id }) => id);
        // Neither takes a shape the line is drawn wholly inside of.
        const round = inBox.filter((id) => {
          const geometry = editor.board.geometry(editor.board.get(id) as BoardItem);
          const corners = [
            { x, y },
            { x: right, y },
            { x, y: bottom },
            { x: right, y: bottom },
          ];
          const sides = [...geometry.sides()].map(([from]) => from);
          const within = sides.some((p) => p.x > x && p.x < right && p.y > y && p.y < bottom);
          const crossed = corners.some((p) => geometry.distanceTo(p) > 0);
          return within || crossed;
        });
        editor.take("lasso");
        hand.press(x, y);
        for (const to of [
          [right, y],
          [right, bottom],
          [x, bottom],
        ] as const)
          hand.move(...to);
        hand.release(x, bottom);
        expect(selected()).toEqual(round.sort());
      }),
    );
  });
});

describe("changing", () => {
  test("a corner resizes; Shift keeps the proportion, Alt the middle", () => {
    const start = shape("a", place(100, 100, 200, 100));
    const run = (keys: object) => {
      const { store, editor, hand } = setUp([start]);
      editor.select(["a"]);
      hand.drag([300, 200], [340, 210], keys);
      return at(store.get("a"));
    };
    expect(run({})).toEqual([100, 100, 240, 110]);
    expect(run({ shift: true })).toEqual([100, 100, 236, 118]);
    expect(run({ alt: true })).toEqual([60, 90, 280, 120]);
  });

  test("a modifier pressed or let go bends the gesture with no move of the hand", () => {
    const { store, editor, hand } = setUp([shape("a", place(100, 100, 200, 100))]);
    editor.select(["a"]);
    hand.press(300, 200);
    hand.move(340, 210);
    hand.key("Alt", { alt: true });
    expect(at(store.get("a"))).toEqual([60, 90, 280, 120]);
    editor.keyUp({ key: "Alt", repeat: false, shift: false, alt: false, command: false });
    expect(at(store.get("a"))).toEqual([100, 100, 240, 110]);
  });

  test("a screen is never made smaller than the API takes", () => {
    const { store, editor, hand } = setUp([screen("p", place(100, 100, 200, 400))]);
    editor.select(["p"]);
    hand.drag([300, 500], [0, 0]);
    expect(at(store.get("p"))).toEqual([100, 100, 40, 80]);
  });

  test("several are stretched together, and turned about their middle", () => {
    const { store, editor, hand } = setUp([a, b]);
    editor.select(["a", "b"]);
    hand.drag([400, 200], [700, 300]);
    expect([at(store.get("a")), at(store.get("b"))]).toEqual([
      [100, 100, 200, 200],
      [500, 100, 200, 200],
    ]);
    editor.undo();
    // From outside the right bottom corner, a quarter turn.
    hand.press(410, 210);
    hand.move(190, 310, { shift: true });
    hand.release(190, 310, { shift: true });
    expect(store.get("a")).toMatchObject({ x: 200, y: 0, angle: 90 });
    expect(store.get("b")).toMatchObject({ x: 200, y: 200, angle: 90 });
  });

  test("Shift turns one alone to steps of 15° of its own angle", () => {
    const { store, editor, hand } = setUp([shape("a", place(100, 100, 100, 100), { angle: 7 })]);
    editor.select(["a"]);
    const middle = { x: 150, y: 150 };
    const corner = { x: middle.x + 88 * Math.cos(0.9), y: middle.y + 88 * Math.sin(0.9) };
    hand.press(corner.x, corner.y);
    hand.move(corner.x - 30, corner.y + 20, { shift: true });
    hand.release(corner.x - 30, corner.y + 20, { shift: true });
    const item = store.get("a");
    expect(item && "angle" in item && (item.angle ?? 0) % 15).toBe(0);
    expect(item).not.toMatchObject({ angle: 7 });
  });

  test("what is locked does not move with the others", () => {
    const { store, editor, hand } = setUp([a, { ...b, locked: true }]);
    editor.select(["a", "b"]);
    hand.drag([150, 150], [160, 150]);
    expect([store.get("a")?.x, store.get("b")]).toEqual([110, { ...b, locked: true }]);
    // Nor is it turned from outside a corner.
    hand.move(410, 210);
    expect(editor.cursor.kind).toBe("default");
    hand.key("Delete");
    expect([...store.values()].map(({ id }) => id)).toEqual(["b"]);
  });

  test("Alt drags a copy, tied within itself, and gives it up when let go", () => {
    const { store, editor, hand, selected } = setUp([
      section("s", place(0, 0, 600, 600)),
      screen("p", place(200, 200), { parentId: "s" }),
      arrow("w", { x: 700, y: 50 }, { x: -100, y: 0 }, { fromId: "p", toId: "a", group: ["g"] }),
    ]);
    const before = snapshot(store);
    editor.select(["s", "w"]);
    hand.press(50, 50);
    hand.move(1050, 50, { alt: true });
    expect(store.size).toBe(6);
    hand.move(1050, 50);
    expect(store.size).toBe(3);
    expect(store.get("s")?.x).toBe(1000);
    hand.move(1050, 50, { alt: true });
    hand.release(1050, 50, { alt: true });
    for (const id of ["s", "p", "w"]) expect(store.get(id)).toEqual(before[id] as BoardItem);
    const copies = [...store.values()].filter(({ id }) => id.startsWith("new"));
    const page = copies.find((one) => one.typeName === "screen");
    const ground = copies.find((one) => one.typeName === "section");
    const line = copies.find((one) => one.typeName === "object");
    expect(page).toMatchObject({ x: 1200, parentId: ground?.id, copyOf: "p" });
    expect(line).toMatchObject({ x: 1700, fromId: page?.id, toId: null });
    expect(line?.group).not.toEqual(["g"]);
    expect(selected()).toEqual([ground?.id, line?.id].map(String).sort());
    editor.undo();
    expect(snapshot(store)).toEqual(before);
  });
});

describe("by the keys alone", () => {
  test("one goes from a thing to the next, into a section and out, then off the board", () => {
    const { hand, selected } = setUp([
      section("s", place(0, 0, 600, 600)),
      screen("one", place(50, 50), { parentId: "s" }),
      screen("two", place(200, 50), { parentId: "s" }),
      shape("far", place(700, 0)),
    ]);
    expect(hand.key("Tab")).toBe(true);
    expect(selected()).toEqual(["s"]);
    hand.key("Enter");
    hand.key("Tab");
    expect(selected()).toEqual(["two"]);
    hand.key("Tab", { shift: true });
    expect(selected()).toEqual(["one"]);
    hand.key("Enter", { shift: true });
    hand.key("Tab");
    expect(selected()).toEqual(["far"]);
    expect(hand.key("Tab")).toBe(false);
    expect(selected()).toEqual([]);
  });

  test("Tab reads by rows: what a hand put beside another, a little higher, comes after it", () => {
    const { hand, selected } = setUp([
      shape("below", place(0, 200)),
      { ...shape("turned", place(150, 0)), angle: 15 },
      shape("tall", place(450, -20, 100, 600)),
      shape("higher", place(300, -4)),
      shape("first", place(0, 0)),
    ]);
    const read: string[][] = [];
    while (hand.key("Tab")) read.push(selected());
    expect(read.flat()).toEqual(["first", "turned", "higher", "tall", "below"]);
  });

  test("one moves, resizes, turns, copies, removes, each a step; a key held is one", () => {
    const { store, editor, hand, selected } = setUp([a]);
    hand.key("a", { command: true });
    hand.key("ArrowRight");
    for (let n = 0; n < 5; n++) hand.key("ArrowRight", { repeat: true, shift: true });
    expect(store.get("a")?.x).toBe(151);
    hand.key("ArrowDown", { command: true, shift: true });
    expect(at(store.get("a"))).toEqual([151, 100, 100, 110]);
    hand.key(">");
    expect(store.get("a")).toMatchObject({ angle: 15 });
    hand.key("d", { command: true });
    expect(selected()).toEqual(["new-1"]);
    hand.key("Backspace");
    expect(store.size).toBe(1);
    for (let n = 0; n < 5; n++) hand.key("z", { command: true });
    expect(store.get("a")).toEqual(a);
    expect(editor.history.canUndo).toBe(false);
    hand.key("z", { command: true, shift: true });
    expect(store.get("a")?.x).toBe(151);
  });
});

describe("a real board", () => {
  const items = realBoard();

  test("holds 1,000 screens, 900 drawings and 551 sections four deep", () => {
    const count = (typeName: string) => items.filter((one) => one.typeName === typeName).length;
    expect([count("screen"), count("object"), count("section")]).toEqual([1000, 900, 551]);
  });

  test("a hover and a drag look at what is near, not at the board", () => {
    const { store, editor, hand } = setUp(items);
    const target = store.get("z0-0-0-0-s1") as BoardItem;
    const from = [target.x + 20, target.y + 20] as const;
    hand.move(...from);
    // Asked again for each item of the board, this would answer thousands.
    let read = 0;
    const get = store.get.bind(store);
    store.get = (id) => {
      read++;
      return get(id);
    };
    hand.move(from[0] + 1, from[1]);
    expect(read).toBeLessThan(60);
    hand.press(...from);
    hand.move(from[0] + 30, from[1]);
    read = 0;
    hand.move(from[0] + 60, from[1]);
    expect(read).toBeLessThan(20);
    expect(editor.busy).toBe(true);
  });
});
