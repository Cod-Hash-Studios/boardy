import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { type Arrangement, arrange } from "../src/arrange/align";
import { restack } from "../src/arrange/order";
import { placed } from "../src/arrows/arrows";
import { isIn, targetOf } from "../src/arrows/target";
import { openEditor } from "../src/board-editor";
import type { Arrow, BoardItem } from "../src/model/board-item";
import { RecordStore } from "../src/model/record-store";
import { arrow, handOn, place, realBoard, screen, section, shape, snapshot } from "./tools/boards";

function open(items: readonly BoardItem[]) {
  const store = new RecordStore<BoardItem>();
  store.transact(() => store.put(items), "remote");
  let made = 0;
  const { editor, arrows, close } = openEditor({
    store,
    newId: () => `new-${++made}`,
    names: { zone: "Zone", section: "Section" },
    labelSize: () => ({ w: 60, h: 20 }),
  });
  editor.setSize({ width: 4000, height: 4000 });
  const at = (id: string) => store.get(id) as BoardItem;
  const line = (id: string) => store.get(id) as Arrow;
  const theirs = (...changed: BoardItem[]) => store.transact(() => store.put(changed), "remote");
  return { store, editor, arrows, close, hand: handOn(editor), at, line, theirs };
}

const start: readonly BoardItem[] = [
  section("zone", place(0, 0, 1200, 1000)),
  section("in", place(100, 100, 500, 500), { parentId: "zone" }),
  section("far", place(1500, 0, 900, 900)),
  screen("s", place(150, 150, 200, 300), { parentId: "in" }),
  screen("t", place(700, 200, 200, 300), { parentId: "zone" }),
  shape("a", place(1600, 100), { parentId: "far", group: ["g"] }),
  shape("b", place(1750, 100), { parentId: "far", group: ["g"], shape: "ellipse" }),
  shape("c", place(1600, 500, 120, 60), { angle: 30, round: true }),
  shape("d", place(2600, 100, 200, 200), { shape: "diamond", width: 4, unit: 8 }),
  { ...shape("n", place(2600, 500, 200, 50)), kind: "note", text: "words" } as BoardItem,
  arrow("s-t", { x: 354, y: 300 }, { x: 342, y: 50 }, { fromId: "s", toId: "t", route: "elbow" }),
  arrow("t-c", { x: 904, y: 350 }, { x: 700, y: 180 }, { fromId: "t", toId: "c" }),
  arrow("d-n", { x: 2700, y: 304 }, { x: 0, y: 192 }, { fromId: "d", toId: "n", route: "curve" }),
];

/** What must hold of a board whatever was done to it. */
function check(store: RecordStore<BoardItem>): void {
  for (const item of store.values()) {
    const seen = new Set([item.id]);
    for (let up = item.parentId; up !== null; up = store.get(up)?.parentId ?? null) {
      expect(seen.has(up) || !store.get(up)).toBe(false);
      seen.add(up);
    }
    for (const size of [item.x, item.y, item.w, item.h]) expect(Number.isFinite(size)).toBe(true);
    expect(Math.min(item.w, item.h)).toBeGreaterThanOrEqual(0);
    if (item.typeName !== "object" || item.kind !== "arrow") {
      if (item.typeName !== "object" || item.kind !== "draw") {
        expect(Math.min(item.w, item.h)).toBeGreaterThan(0);
      }
      continue;
    }
    for (const id of [item.fromId, item.toId]) if (id) expect(store.get(id)).toBeDefined();
  }
}

const spot = fc.record({
  x: fc.integer({ min: 0, max: 3000 }),
  y: fc.integer({ min: 0, max: 1200 }),
});
const keys = fc.record({ shift: fc.boolean(), alt: fc.boolean(), command: fc.boolean() });
const act = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant("drag" as const),
      tool: fc.constantFrom("v", "v", "v", "v", "q", "r", "o", "d", "l", "a", "p", "e", "f", "t"),
      path: fc.array(spot, { minLength: 2, maxLength: 5 }),
      keys,
      escapes: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("grab" as const),
      ids: fc.uniqueArray(fc.constantFrom(...start.map(({ id }) => id)), {
        minLength: 1,
        maxLength: 4,
      }),
      corner: fc.constantFrom([0, 0], [1, 1], [0, 1], [1, 0.5], [0.5, 0], [1.02, 1.02]),
      way: spot,
      keys,
      escapes: fc.boolean(),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("key" as const),
      ids: fc.uniqueArray(fc.constantFrom(...start.map(({ id }) => id)), {
        minLength: 1,
        maxLength: 4,
      }),
      key: fc.constantFrom(
        ["Delete", {}],
        ["d", { command: true }],
        ["g", { command: true }],
        ["g", { command: true, shift: true }],
        ["l", { command: true, shift: true }],
        ["ArrowRight", { shift: true }],
        ["ArrowDown", { command: true }],
        [">", {}],
        ["]", {}],
        ["[", {}],
        ["]", { command: true }],
        ["[", { command: true }],
        ["z", { command: true }],
        ["z", { command: true, shift: true }],
      ) as fc.Arbitrary<[string, object]>,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("arrange" as const),
      ids: fc.uniqueArray(fc.constantFrom(...start.map(({ id }) => id)), {
        minLength: 1,
        maxLength: 4,
      }),
      how: fc.constantFrom<Arrangement>("left", "middle", "spread-x", "bottom"),
    }),
  },
);

function play(
  { editor, hand, store }: ReturnType<typeof open>,
  one: typeof act extends fc.Arbitrary<infer A> ? A : never,
) {
  const stays = snapshot(store);
  if (one.kind === "drag") {
    editor.take("select");
    hand.key(one.tool);
    const [first, ...others] = one.path;
    if (!first) return;
    hand.rest();
    hand.press(first.x, first.y, one.keys);
    for (const { x, y } of others) hand.move(x, y, one.keys);
    const last = others.at(-1) ?? first;
    if (!one.escapes) hand.release(last.x, last.y, one.keys);
    else {
      hand.key("Escape");
      expect(snapshot(store)).toEqual(stays);
    }
    return;
  }
  editor.take("select");
  editor.select(editor.board.roots(new Set(one.ids)));
  if (one.kind === "key") hand.key(...one.key);
  else if (one.kind === "arrange") arrange(editor, one.how);
  else {
    const held = editor.interaction.selection;
    if (!held) return;
    const { x, y, w, h } = held.box;
    const [across = 0, down = 0] = one.corner;
    const from = [x + w * across, y + h * down] as const;
    hand.rest();
    hand.press(...from, one.keys);
    hand.move(from[0] + one.way.x / 3 - 500, from[1] + one.way.y / 3 - 200, one.keys);
    hand.move(from[0] + one.way.x / 2 - 700, from[1] + one.way.y / 2 - 300, one.keys);
    if (!one.escapes)
      hand.release(from[0] + one.way.x / 2 - 700, from[1] + one.way.y / 2 - 300, one.keys);
    else {
      hand.key("Escape");
      expect(snapshot(store)).toEqual(stays);
    }
  }
}

test("whatever is done with whatever tool, the board holds, and undo then redo go through it exactly", () => {
  fc.assert(
    fc.property(fc.array(act, { minLength: 1, maxLength: 12 }), (acts) => {
      const board = open(start);
      const { store, editor } = board;
      const before = snapshot(store);
      for (const one of acts) {
        play(board, one);
        check(store);
      }
      const states: Record<string, BoardItem>[] = [];
      while (editor.history.canRedo) editor.redo();
      const furthest = snapshot(store);
      while (editor.history.canUndo) {
        states.push(snapshot(store));
        editor.undo();
        check(store);
      }
      expect(snapshot(store)).toEqual(before);
      while (editor.history.canRedo) {
        editor.redo();
        expect(snapshot(store)).toEqual(states.pop() ?? {});
      }
      expect(snapshot(store)).toEqual(furthest);
    }),
    { numRuns: Number(process.env.RUNS ?? 200), includeErrorInReport: true },
  );
}, 60000);

describe("a gesture, all the parts of the editor together", () => {
  test("a screen dragged lines up, goes in a section, and its arrow follows, all one step", () => {
    const { store, editor, hand, at, line } = open([
      section("zone", place(1000, 0, 1000, 1000)),
      screen("s", place(0, 0, 200, 300)),
      screen("t", place(1100, 100, 200, 300), { parentId: "zone" }),
      arrow("to", { x: 204, y: 150 }, { x: 892, y: 100 }, { fromId: "s", toId: "t" }),
    ]);
    const before = snapshot(store);
    hand.press(100, 150);
    hand.move(900, 200);
    hand.move(1503, 253);
    expect(editor.interaction.guides.length).toBeGreaterThan(0);
    hand.release(1503, 253);
    expect(at("s")).toMatchObject({ y: 100, parentId: "zone" });
    expect(line("to")).toMatchObject({ y: 250, fromId: "s", toId: "t" });
    editor.undo();
    expect(snapshot(store)).toEqual(before);
    expect(editor.history.canUndo).toBe(false);
  });

  test("things resized with the arrow between them keep it held as it was", () => {
    const note = { ...shape("n", place(400, 0, 200, 200)), kind: "note", text: "" } as BoardItem;
    const { store, editor, hand, at, line } = open([
      shape("a", place(0, 0, 200, 200)),
      note,
      shape("out", place(0, 1000, 200, 200)),
      arrow("a-n", { x: 204, y: 100 }, { x: 192, y: 0 }, { fromId: "a", toId: "n" }),
      arrow("a-out", { x: 100, y: 204 }, { x: 0, y: 792 }, { fromId: "a", toId: "out" }),
    ]);
    editor.select(["a", "n", "a-n", "a-out"]);
    const box = editor.interaction.selection?.box ?? place(0, 0);
    const corner = [box.x + box.w, box.y + box.h] as const;
    hand.press(...corner);
    hand.move(400, 900);
    hand.move(230, 420);
    hand.release(230, 420);
    for (const id of ["a-n", "a-out"]) {
      const [first, last] = [placed(line(id))[0], placed(line(id)).at(-1)];
      if (!first || !last) throw new Error("No ends");
      const [from, to] = [line(id).fromId, line(id).toId].map((end) => targetOf(at(end ?? "")));
      expect(from && isIn(from, first)).toBe(false);
      expect(to && isIn(to, last)).toBe(false);
      expect(from?.rim.distanceTo(first)).toBeLessThan(5);
      expect(to?.rim.distanceTo(last)).toBeLessThan(5);
    }
    editor.undo();
    expect(store.get("a-n")).toMatchObject({ x: 204, y: 100, w: 192 });
  });

  test("a resize in proportion, brought by a guide onto the corner that stays, leaves something", () => {
    const { hand, at, editor } = open([
      shape("a", place(500, 500, 200, 200)),
      shape("edge", place(500, 0, 60, 60)),
    ]);
    editor.select(["a"]);
    hand.press(700, 700, { shift: true });
    hand.move(600, 600, { shift: true });
    hand.move(502, 502, { shift: true });
    hand.release(502, 502, { shift: true });
    expect(at("a").w).toBeGreaterThanOrEqual(1);
  });

  test("Enter draws in the middle of the view what each tool draws, and leaves the pointer's own be", () => {
    const { store, editor, hand } = open([]);
    editor.setSize({ width: 1200, height: 800 });
    editor.look({ x: 1000, y: 0, zoom: 0.5 });
    const drawn = (letter: string) => {
      hand.key(letter);
      expect(hand.key("Enter")).toBe(true);
      const [id = ""] = editor.selection.ids;
      const made = store.get(id);
      expect(editor.tool).toBe("select");
      editor.undo();
      expect(store.size).toBe(0);
      return made && [made.x, made.y, made.w, made.h];
    };
    // The middle of the view is 2200, 800 on the board, where a pixel of the screen is two.
    for (const letter of ["r", "o", "d"]) expect(drawn(letter)).toEqual([2100, 700, 200, 200]);
    expect(drawn("l")).toEqual([2000, 800, 400, 0]);
    expect(drawn("a")).toEqual([2000, 800, 400, 0]);
    expect(drawn("f")).toEqual([1800, 500, 800, 600]);

    // Neither a key held down, nor one of another meaning, nor a tool that draws by hand alone.
    hand.key("r");
    expect(hand.key("Enter", { repeat: true })).toBe(false);
    expect(hand.key("Enter", { command: true })).toBe(false);
    for (const letter of ["p", "e", "q", "h"]) {
      hand.key(letter);
      expect([letter, hand.key("Enter")]).toEqual([letter, false]);
    }
    expect(store.size).toBe(0);

    // The next click there is a first one, wherever Enter drew.
    hand.key("r");
    hand.key("Enter");
    hand.click(600, 400);
    expect(editor.selection.ids.size).toBe(1);
  });

  test("an arrow that ends where it began is none", () => {
    const { store, editor, hand } = open([]);
    hand.key("a");
    hand.press(100, 100);
    hand.move(300, 300);
    hand.release(100, 100);
    expect([store.size, editor.history.canUndo, editor.tool]).toEqual([0, false, "arrow"]);
  });

  test("an arrow drawn from afar is as wide on screen as a shape is", () => {
    const { editor, hand, line } = open([]);
    editor.look({ x: 0, y: 0, zoom: 0.125 });
    hand.key("a");
    hand.drag([100, 100], [300, 300]);
    hand.key("r");
    hand.drag([500, 100], [700, 300]);
    const { width, unit } = line("new-1");
    expect(line("new-2")).toMatchObject({ width, unit } as object);
    expect((width ?? 1) * (unit ?? 1)).toBe(16);
  });

  test("a wide line is taken by all its width", () => {
    const { editor, hand } = open([
      arrow("wide", { x: 100, y: 100 }, { x: 800, y: 0 }, { width: 4, unit: 32 }),
    ]);
    hand.click(500, 155);
    expect([...editor.selection.ids]).toEqual(["wide"]);
    hand.click(500, 180);
    expect(editor.selection.ids.size).toBe(0);
  });

  test("a copy of one of a group stays in that group, a copy of all of it makes another", () => {
    const { editor, hand, at } = open([
      shape("a", place(0, 0), { group: ["g"] }),
      shape("b", place(300, 0), { group: ["g"] }),
    ]);
    hand.double(50, 50);
    hand.drag([50, 50], [50, 400], { alt: true });
    expect(at("new-1").group).toEqual(["g"]);
    expect(editor.selection.entered).toBe("g");
    editor.undo();
    editor.select(["a", "b"]);
    hand.key("d", { command: true });
    const [one, other] = editor.selected();
    expect(one?.group).toEqual(other?.group);
    expect(one?.group).not.toEqual(["g"]);
  });

  test("the secondary button draws no section, nor a lasso", () => {
    const { store, editor, hand } = open([]);
    for (const tool of ["f", "q"]) {
      hand.key(tool);
      hand.drag([100, 100], [500, 500], { button: 2 });
      hand.press(100, 100, { button: 2 });
      expect([store.size, editor.busy]).toEqual([0, false]);
      hand.key("Escape");
      expect(editor.tool).toBe("select");
    }
  });

  test("an arrow is pressed where it is drawn once someone else moves what it is on", () => {
    const { editor, arrows, line, theirs } = open([
      shape("a", place(0, 0)),
      shape("b", place(600, 0)),
      arrow("to", { x: 104, y: 50 }, { x: 492, y: 0 }, { fromId: "a", toId: "b", route: "elbow" }),
    ]);
    const was = editor.board.geometry(line("to"));
    editor.select(["to"]);
    expect(editor.interaction.selected).toEqual([was]);
    theirs(shape("b", place(300, 0)));
    const drawn = arrows.path(line("to")).points;
    expect(drawn.some((point) => was.distanceTo(point) > 1)).toBe(true);
    const [shown] = editor.interaction.selected;
    for (const point of drawn) expect(shown?.distanceTo(point)).toBe(0);
  });
});

describe("one pile for every kind", () => {
  const over = [
    section("zone", place(0, 0, 1000, 1000)),
    screen("s", place(100, 100, 300, 300), { parentId: "zone" }),
    shape("d", place(150, 150), { parentId: "zone" }),
    shape("page", place(200, 200)),
  ];
  const pressed = (board: ReturnType<typeof open>, x: number, y: number) =>
    board.editor.board.at({ x, y }, 0)?.id;

  test("a drawing goes behind a screen, never behind the section it lies on", () => {
    const board = open(over);
    board.editor.select(["d"]);
    restack(board.editor, "back");
    expect(pressed(board, 160, 160)).toBe("s");
    board.editor.select(["page"]);
    restack(board.editor, "back");
    expect(board.editor.board.compare(board.at("page"), board.at("zone"))).toBeGreaterThan(0);
    board.editor.undo();
    board.editor.undo();
    expect(pressed(board, 160, 160)).toBe("d");
  });

  test("a screen goes to the front of its section, and stays under what is over that one", () => {
    const board = open(over);
    board.editor.select(["s"]);
    restack(board.editor, "front");
    expect(pressed(board, 160, 160)).toBe("s");
    expect(pressed(board, 210, 210)).toBe("page");
    restack(board.editor, "backward");
    expect(pressed(board, 160, 160)).toBe("d");
  });

  test("a section over a shape with no fill has the press, not that shape", () => {
    const { fill: _, ...bare } = shape("bare", place(0, 0, 500, 500), { layer: -(2 ** 22) });
    const board = open([section("zone", place(100, 100, 200, 200)), bare]);
    expect(pressed(board, 200, 200)).toBe("zone");
    expect(pressed(board, 400, 400)).toBe("bare");
  });
});

describe("with someone else on the board", () => {
  test("what they move, remove or recolour while it is dragged stays theirs, Escape or not", () => {
    for (const escapes of [true, false]) {
      const { store, hand, editor, at, theirs } = open([
        section("zone", place(0, 0, 1000, 1000)),
        ...["a", "b", "c"].map((id, n) => shape(id, place(n * 200, 1200))),
      ]);
      editor.select(["a", "b", "c"]);
      hand.press(50, 1250);
      hand.move(100, 1000);
      theirs({ ...at("a"), x: 3000 }, { ...at("b"), color: "#00ff00" } as BoardItem);
      store.transact(() => store.remove(["c", "zone"]), "remote");
      hand.move(100, 700);
      if (escapes) hand.key("Escape");
      else hand.release(100, 700);
      check(store);
      expect(at("a").x).toBe(3000);
      expect(at("b")).toMatchObject({ color: "#00ff00", y: escapes ? 1200 : 650 });
      expect(store.size).toBe(2);
      while (editor.history.canUndo) editor.undo();
      expect(at("a").x).toBe(3000);
      expect(at("b")).toMatchObject({ color: "#00ff00", y: 1200 });
    }
  });
});

test("on a real board, a screen dragged with every rule at work reads what is near alone", () => {
  const { store, editor, hand } = open(realBoard());
  let read = 0;
  const get = store.get.bind(store);
  store.get = (id) => {
    read++;
    return get(id);
  };
  store.values = () => {
    throw new Error("The whole board is read");
  };
  editor.look({ x: 0, y: 0, zoom: 1 });
  editor.setSize({ width: 1600, height: 900 });
  editor.select(["z0-0-0-0-s0"]);
  hand.press(300, 500);
  hand.move(320, 520);
  read = 0;
  for (let n = 0; n < 50; n++) hand.move(320 + n * 10, 520 + n * 5);
  expect(read / 50).toBeLessThan(400);
  hand.release(820, 770);
});
