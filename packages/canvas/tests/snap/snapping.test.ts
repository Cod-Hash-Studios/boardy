import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import type { Bounds, Point } from "../../src/geometry/bounds";
import type { BoardItem } from "../../src/model/board-item";
import { snapping } from "../../src/snap/snapping";
import type { Tool } from "../../src/tools/tool";
import { arrow, place, realBoard, section, setUp, shape } from "../tools/boards";

const VIEW = { width: 4000, height: 4000 };
const board = (items: readonly BoardItem[], zoom = 1, size = VIEW) => {
  const made = setUp(items, { constraints: [snapping] });
  made.editor.setSize(size);
  made.editor.look({ x: 0, y: 0, zoom });
  const boxOf = (id: string): Bounds => {
    const item = made.store.get(id);
    if (!item) throw new Error(`No item ${id}`);
    return { x: item.x, y: item.y, w: item.w, h: item.h };
  };
  /** Pressed at `from` and dragged by `by`, both on the board, and still held. */
  const hold = (from: Point, by: Point, more = {}) => {
    made.hand.rest();
    made.hand.press(from.x * zoom, from.y * zoom, more);
    made.hand.move((from.x + by.x / 2) * zoom, (from.y + by.y / 2) * zoom, more);
    made.hand.move((from.x + by.x) * zoom, (from.y + by.y) * zoom, more);
  };
  return { ...made, boxOf, hold };
};

describe("a box moved", () => {
  test("lines its side up with another's, and shows the line they share", () => {
    const { editor, boxOf, hold } = board([
      shape("a", place(100, 100)),
      shape("b", place(700, 600, 80, 80)),
    ]);
    hold({ x: 740, y: 640 }, { x: -596, y: -200 });
    expect(boxOf("b")).toEqual(place(100, 400, 80, 80));
    expect(editor.interaction.guides).toEqual([
      { from: { x: 100, y: 100 }, to: { x: 100, y: 480 } },
    ]);
  });

  test("lines its middle up with another's, on a whole pixel", () => {
    const { boxOf, hold } = board([
      shape("a", place(100, 100, 101, 100)),
      shape("b", place(700, 600, 40, 40)),
    ]);
    hold({ x: 720, y: 620 }, { x: -572, y: -200 });
    expect(boxOf("b").x).toBe(131);
  });

  test("stands as far from its neighbours as they do from each other", () => {
    const row = [shape("a", place(0, 0)), shape("b", place(130, 10))];
    const after = board([...row, shape("c", place(900, 300, 57, 100))]);
    after.hold({ x: 920, y: 350 }, { x: 263 - 900, y: -273 });
    expect(after.boxOf("c").x).toBe(260);
    // The two gaps, each a line and its two ends.
    expect(after.editor.interaction.guides).toHaveLength(6);

    const between = board([
      shape("a", place(0, 0)),
      shape("b", place(300, 0)),
      shape("c", place(900, 300, 57, 90)),
    ]);
    between.hold({ x: 920, y: 350 }, { x: 175 - 900, y: -273 });
    expect(between.boxOf("c").x).toBe(172);
  });

  test("is free with ⌘, and from what is held out of sight, held within a section or a line", () => {
    const from = { x: 740, y: 640 };
    const by = { x: -596, y: -200 };
    const b = shape("b", place(700, 600, 80, 80));
    const free = place(104, 400, 80, 80);
    const loose = board([shape("a", place(100, 100)), b]);
    loose.hold(from, by, { command: true });
    expect(loose.boxOf("b")).toEqual(free);
    expect(loose.editor.interaction.guides).toEqual([]);

    const far = board([shape("a", place(100, 5000)), b]);
    far.hold(from, by);
    expect(far.boxOf("b")).toEqual(free);

    const zone = section("z", place(40, 10, 300, 250));
    const inside = board([zone, shape("a", place(100, 100), { parentId: "z" }), b]);
    inside.hold(from, by);
    expect(inside.boxOf("b")).toEqual(free);

    const line = board([arrow("a", { x: 100, y: 100 }, { x: 50, y: 100 }), b]);
    line.hold(from, by);
    expect(line.boxOf("b")).toEqual(free);
  });

  test("lines up with what someone else moves, brings and removes meanwhile, and where the view goes", () => {
    const { store, editor, hand, boxOf, hold } = board([
      shape("a", place(100, 100)),
      shape("b", place(700, 600, 80, 80)),
      shape("away", place(5000, 300)),
    ]);
    hold({ x: 740, y: 640 }, { x: -596, y: -200 });
    const x = (at: number) => {
      hand.move(at + 40, 440);
      return boxOf("b").x;
    };
    expect(x(104)).toBe(100);
    store.transact(() => store.put([shape("a", place(107, 100))]), "remote");
    expect(x(104)).toBe(107);
    store.transact(() => store.remove(["a"]), "remote");
    expect(x(104)).toBe(104);
    store.transact(() => store.put([shape("new", place(101, 100))]), "remote");
    expect(x(104)).toBe(101);
    editor.look({ x: 2000, y: 0, zoom: 1 });
    expect(x(3004)).toBe(5000);
  });

  test("goes straight with Shift, whatever is beside its way", () => {
    const { boxOf, hold } = board([shape("a", place(100, 100)), shape("b", place(700, 103))]);
    hold({ x: 740, y: 140 }, { x: -300, y: 0 }, { shift: true });
    expect(boxOf("b").y).toBe(103);
  });

  test("is pulled from the same distance on the display at any zoom, and never from further", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(0.05, 0.25, 0.5, 1, 2, 4),
        fc.integer({ min: -30, max: 30 }),
        (zoom, off) => {
          const side = 400 / zoom;
          const { boxOf, hold } = board(
            [
              shape("a", place(0, 0, side, side)),
              shape("b", place(side * 2, side * 3, side / 2, side / 2)),
            ],
            zoom,
            { width: 2000, height: 2000 },
          );
          const by = Math.round(off / zoom);
          hold({ x: side * 2.25, y: side * 3.25 }, { x: by - side * 2, y: -side });
          expect(boxOf("b").x).toBe(Math.abs(by * zoom) <= 6 ? 0 : by);
        },
      ),
    );
  });

  test("never lands further than the pull from where the hand put it", () => {
    const box = fc.record({
      x: fc.integer({ min: 0, max: 900 }),
      y: fc.integer({ min: 0, max: 900 }),
      w: fc.integer({ min: 30, max: 300 }),
      h: fc.integer({ min: 30, max: 300 }),
    });
    fc.assert(
      fc.property(fc.array(box, { maxLength: 12 }), box, (others, by) => {
        const { boxOf, hold } = board([
          ...others.map((at, n) => shape(`s${n}`, at)),
          shape("mine", place(2000, 2000, 90, 70)),
        ]);
        hold({ x: 2040, y: 2030 }, { x: by.x - 2000, y: by.y - 2000 });
        const { x, y } = boxOf("mine");
        expect(Math.abs(x - by.x)).toBeLessThanOrEqual(6);
        expect(Math.abs(y - by.y)).toBeLessThanOrEqual(6);
        expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true);
      }),
    );
  });
});

describe("a box resized", () => {
  test("lines the side in hand up, the other staying", () => {
    const { editor, boxOf, hold } = board([
      shape("a", place(100, 100)),
      shape("b", place(40, 400, 80, 80)),
    ]);
    editor.select(["b"]);
    hold({ x: 120, y: 440 }, { x: 77, y: 0 });
    expect(boxOf("b")).toEqual(place(40, 400, 160, 80));
    expect(editor.interaction.guides).toEqual([
      { from: { x: 200, y: 100 }, to: { x: 200, y: 480 } },
    ]);
  });

  test("keeps its proportion where it must, and reaches the line exactly", () => {
    const { editor, boxOf, hold } = board([
      shape("a", place(100, 100)),
      shape("b", place(40, 400, 90, 70)),
    ]);
    editor.select(["b"]);
    hold({ x: 130, y: 470 }, { x: 67, y: 53 }, { shift: true });
    const { x, y, w, h } = boxOf("b");
    expect([x, y]).toEqual([40, 400]);
    expect(x + w).toBeCloseTo(200, 6);
    expect(w / h).toBeCloseTo(90 / 70, 6);
  });

  test("reaches the line from its middle with Alt", () => {
    const { editor, boxOf, hold } = board([
      shape("a", place(100, 100)),
      shape("b", place(40, 400, 80, 80)),
    ]);
    editor.select(["b"]);
    hold({ x: 120, y: 440 }, { x: 77, y: 0 }, { alt: true });
    expect(boxOf("b")).toEqual(place(-40, 400, 240, 80));
  });

  test("leaves the gap its neighbours leave", () => {
    const { editor, boxOf, hold } = board([
      shape("a", place(0, 0)),
      shape("b", place(130, 0, 60, 100)),
      shape("c", place(400, 0)),
    ]);
    editor.select(["b"]);
    hold({ x: 190, y: 50 }, { x: 177, y: 0 });
    expect(boxOf("b")).toEqual(place(130, 0, 240, 100));
    expect(editor.interaction.guides).toHaveLength(6);
  });

  test("stops at its limit rather than show a line it does not reach", () => {
    const zone = section("z", place(100, 400, 200, 200));
    const { editor, boxOf, hold } = board([shape("a", place(20, 0, 100, 40)), zone]);
    editor.select(["z"]);
    hold({ x: 300, y: 500 }, { x: -178, y: 0 });
    expect(boxOf("z")).toEqual(place(100, 400, 40, 200));
    expect(editor.interaction.guides).toEqual([]);
  });

  test("a turned box is resized free of the lines", () => {
    const { editor, hold } = board([
      shape("a", place(100, 100)),
      shape("b", place(40, 400, 80, 80), { angle: 90 }),
    ]);
    editor.select(["b"]);
    hold({ x: 120, y: 440 }, { x: 77, y: 0 });
    expect(editor.interaction.guides).toEqual([]);
  });
});

describe("a point drawn", () => {
  /** Draws from the press, as the tools of shapes and arrows do. */
  const drawing = (item: BoardItem): Tool => ({
    id: "draw",
    cursor: { kind: "cross" },
    press: (_, editor) => ({
      drag: (start) => {
        const constraints = editor.constrain({ kind: "point", ids: new Set([item.id]) });
        const { x, y } = start.board;
        return {
          move(pointer) {
            const gone = { x: pointer.board.x - x, y: pointer.board.y - y };
            const at = (by: Point) => ({ x: x + by.x, y: y + by.y, w: 0, h: 0 });
            const { x: w, y: h } = constraints.adjust(gone, at, pointer);
            editor.write([{ ...item, x, y, w, h }]);
            editor.show({});
          },
        };
      },
    }),
  });
  const drawn = (item: BoardItem) => {
    const { editor, hand, store } = setUp([shape("a", place(100, 100))], {
      tools: [drawing(item)],
      constraints: [snapping],
    });
    hand.press(20, 300);
    hand.move(150, 350);
    hand.move(196, 380);
    return { w: store.get(item.id)?.w, guides: editor.interaction.guides };
  };

  test("lines a shape's corner up, and leaves an arrow's end where it is put", () => {
    expect(drawn(shape("new", place(0, 0)))).toEqual({
      w: 180,
      guides: [{ from: { x: 200, y: 100 }, to: { x: 200, y: 380 } }],
    });
    const line = arrow("new", { x: 0, y: 0 }, { x: 1, y: 1 });
    expect(drawn(line)).toEqual({ w: 176, guides: [] });
  });
});

test("on a real board, a move costs a part of a frame, for a screen or a whole zone", () => {
  for (const [zoom, id] of [
    [0.5, "z0-0-0-0-s0"],
    [0.05, "z0-0-0-0-s0"],
    [0.05, "z0"],
  ] as const) {
    const { editor, hand } = board(realBoard(), zoom, { width: 1600, height: 900 });
    editor.select([id]);
    hand.press(250 * zoom, 400 * zoom, { named: id });
    const times: number[] = [];
    for (let n = 1; n <= 200; n++) {
      const from = performance.now();
      hand.move(250 * zoom + n * 2, 400 * zoom + n);
      times.push(performance.now() - from);
    }
    // Under a millisecond on a machine at rest: the bar is far above, for one that is not.
    expect(times.sort((a, b) => a - b)[100]).toBeLessThan(8);
  }
});
