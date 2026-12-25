import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { heightOf, pileOf, stacked } from "../../src/frames/stack";
import type { BoardItem } from "../../src/model/board-item";
import { place, realBoard, screen, section, setUp, shape } from "../tools/boards";

const order = (items: readonly BoardItem[]) => {
  const { board } = setUp(items).editor;
  return [...items].sort((a, b) => stacked(board, a, b)).map(({ id }) => id);
};

test("with no layer, sections lie under screens and screens under drawings, the larger lower", () => {
  expect(
    order([
      shape("small", place(0, 0, 10, 10)),
      shape("large", place(0, 0, 50, 50), { layer: -3 }),
      screen("s", place(0, 0), { parentId: "in" }),
      section("in", place(0, 0), { parentId: "zone" }),
      screen("page", place(0, 0)),
      section("zone", place(0, 0, 500, 500)),
    ]),
  ).toEqual(["zone", "in", "s", "page", "large", "small"]);
});

test("one stack for every kind: a screen goes over a drawing, a section over a screen with what it holds", () => {
  const over = (item: BoardItem, other: BoardItem): BoardItem => ({
    ...item,
    layer: (item.layer ?? 0) + heightOf(other) + 1 - heightOf(item),
  });
  const note = shape("note", place(0, 0));
  const page = over(screen("page", place(0, 0)), note);
  const zone = over(section("zone", place(0, 0)), page);
  const held = screen("held", place(0, 0), { parentId: "zone" });
  expect(order([held, zone, page, note])).toEqual(["note", "page", "zone", "held"]);
});

test("is one order whatever it is asked from, each section just under all it holds", () => {
  const layers = fc.array(fc.integer({ min: -3, max: 3 }), { minLength: 12, maxLength: 12 });
  const parents = fc.array(fc.nat(), { minLength: 12, maxLength: 12 });
  fc.assert(
    fc.property(layers, parents, fc.integer(), (heights, holders, seed) => {
      const items = heights.map((layer, n): BoardItem => {
        const at = place(0, 0, 10 + (n % 3), 10);
        // Held by a section made before it, or by the page.
        const holder = (holders[n] ?? 0) % (Math.min(n, 6) + 1);
        const more = { layer, parentId: holder === 0 ? null : `i${holder - 1}` };
        if (n < 6) return section(`i${n}`, at, more);
        return n % 2 ? screen(`i${n}`, at, more) : shape(`i${n}`, at, more);
      });
      const sorted = order(items);
      const mixed = items.map((item, n) => ({ item, key: Math.sin(seed + n) }));
      expect(order(mixed.sort((a, b) => a.key - b.key).map(({ item }) => item))).toEqual(sorted);
      const { board } = setUp(items).editor;
      for (const { id } of items) {
        const all = board.withHeld([id]);
        const from = sorted.indexOf(id);
        expect(new Set(sorted.slice(from, from + all.size))).toEqual(all);
      }
    }),
  );
});

describe("the places of the pile", () => {
  const item = fc.record({
    id: fc.integer({ min: 0, max: 30 }),
    size: fc.integer({ min: 1, max: 4 }),
    layer: fc.integer({ min: -2, max: 2 }),
    holder: fc.integer({ min: -4, max: 5 }),
  });
  const page = fc.array(item, { maxLength: 24 }).map((all): BoardItem[] => {
    const made = new Map(
      all.map(({ id, size, layer, holder }) => {
        const parentId = holder >= 0 && holder < id ? `i${holder}` : null;
        const at = place(0, 0, size, size);
        const more = { layer, parentId };
        return [id, id < 6 ? section(`i${id}`, at, more) : shape(`i${id}`, at, more)] as const;
      }),
    );
    return [...made.values()];
  });

  test("rise as the pile does whatever they were, whole numbers apart, for words to go between", () => {
    fc.assert(
      fc.property(fc.array(page, { minLength: 1, maxLength: 12 }), (pages) => {
        let places: ReadonlyMap<string, number> = new Map();
        for (const items of pages) {
          places = pileOf(items, places);
          const up = [...places].sort(([, a], [, b]) => a - b);
          expect(up.map(([id]) => id)).toEqual([...pileOf(items).keys()]);
          expect(new Set(places.values()).size).toBe(items.length);
          expect([...places.values()].every(Number.isInteger)).toBe(true);
        }
      }),
    );
  });

  test("one more, brought over or taken off leaves the others at theirs", () => {
    const real = realBoard();
    const drawing = real.at(-1);
    if (!drawing) throw new Error("no board");
    const were = pileOf(real.slice(0, -1));
    const now = pileOf(real, were);
    expect([...were].every(([id, at]) => now.get(id) === at)).toBe(true);
    const over = real.map((one) => (one === drawing ? { ...one, layer: 9 } : one));
    const then = pileOf(over, now);
    const went = real.filter(({ id }) => then.get(id) !== now.get(id));
    expect(went.map(({ id }) => id)).toEqual([drawing.id]);
    const left = pileOf(real.slice(0, -1), then);
    expect([...left].every(([id, at]) => were.get(id) === at)).toBe(true);
  });

  test("where no room is left between two, all are laid anew", () => {
    const at = (n: number) => shape(`n${n}`, place(0, 0, 2000 - n, 1));
    let items = [at(0), at(1500)];
    let places = pileOf(items);
    for (let n = 1; n < 40; n++) {
      items = [...items, at(n)];
      places = pileOf(items, places);
      const up = [...places].sort(([, a], [, b]) => a - b);
      expect(up.map(([id]) => id)).toEqual([...pileOf(items).keys()]);
    }
  });
});

test("a real board looks as it did", () => {
  const { board } = setUp(realBoard()).editor;
  const items = realBoard();
  const kinds = [...items].sort((a, b) => stacked(board, a, b));
  const objects = kinds.findIndex(({ typeName }) => typeName === "object");
  expect(kinds.slice(objects).every(({ typeName }) => typeName === "object")).toBe(true);
  expect(kinds.length - objects).toBe(900);
});
