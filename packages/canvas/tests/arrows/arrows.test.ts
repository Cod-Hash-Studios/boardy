import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { Arrows, headsOf, isArrow, placed } from "../../src/arrows/arrows";
import { targetOf } from "../../src/arrows/target";
import type { Point } from "../../src/geometry/bounds";
import type { Arrow, BoardItem } from "../../src/model/board-item";
import { RecordStore } from "../../src/model/record-store";
import { Editor } from "../../src/tools/editor";
import { SelectTool } from "../../src/tools/select-tool";
import { movedBy, turnedBy } from "../../src/tools/transform";
import { arrow, place, realBoard, screen, shape } from "../tools/boards";

const ROUTES = [undefined, "curve", "elbow"] as const;

function open(items: readonly BoardItem[]) {
  const store = new RecordStore<BoardItem>();
  store.transact(() => store.put(items), "remote");
  const arrows = new Arrows(store, () => ({ w: 60, h: 20 }));
  let made = 0;
  const editor = new Editor({
    store,
    tools: [new SelectTool()],
    followers: [arrows.follow],
    outlines: [arrows.outline],
    newId: () => `new-${++made}`,
  });
  const at = (id: string) => store.get(id) as Arrow;
  const ends = (id: string) => {
    const points = placed(at(id));
    return [points[0], points.at(-1)] as [Point, Point];
  };
  const write = (...put: BoardItem[]) => editor.step(() => editor.write(put));
  return { store, arrows, editor, at, ends, write };
}

/** An arrow tied to two things, its ends put where they go by a first write. */
const tie = (id: string, fromId: string | null, toId: string | null, more: Partial<Arrow> = {}) =>
  arrow(id, { x: -5000, y: -5000 }, { x: 10000, y: 10000 }, { fromId, toId, ...more });

const a = shape("a", place(0, 0));
const b = shape("b", place(300, 0));

describe("an arrow tied to two things", () => {
  test("touches both, whatever they are and however they are turned, moved and resized", () => {
    const kinds = fc.constantFrom("rectangle", "ellipse", "diamond");
    const spot = fc.record({
      x: fc.integer({ min: -900, max: 900 }),
      y: fc.integer({ min: -900, max: 900 }),
      w: fc.integer({ min: 20, max: 300 }),
      h: fc.integer({ min: 20, max: 300 }),
    });
    fc.assert(
      fc.property(
        fc.constantFrom(...ROUTES),
        kinds,
        spot,
        spot,
        fc.integer({ min: -179, max: 180 }),
        (route, kind, before, after, angle) => {
          const one = shape("a", place(2000, 0), { shape: kind });
          const { store, write, ends } = open([one, { ...b, ...before }]);
          write(tie("c", "a", "b", route ? { route } : {}));
          write({ ...b, ...after, angle } as BoardItem);
          for (const [index, id] of ["a", "b"].entries()) {
            const target = targetOf(store.get(id) as BoardItem);
            const away = target.whole.distanceTo(ends("c")[index] as Point);
            expect(away).toBeGreaterThan(0);
            expect(away).toBeLessThan(4.1);
          }
        },
      ),
    );
  });

  test("points at the same place of a screen as it moves, grows and shows", () => {
    const { write, ends } = open([a, screen("s", place(300, 0, 400, 800))]);
    write(arrow("c", { x: 104, y: 50 }, { x: 296, y: 150 }, { fromId: "a", toId: "s" }));
    expect(ends("c")[1]).toEqual({ x: 400, y: 200 });
    write(screen("s", place(500, 100, 800, 800)));
    expect(ends("c")[1]).toEqual({ x: 700, y: 300 });
  });

  test("stays when what it is on goes, that end free, and an undo ties it again", () => {
    for (const route of ROUTES) {
      const { store, editor, at, ends, write } = open([a, b]);
      write(tie("c", "a", "b", route ? { route } : {}));
      const was = [at("c"), ends("c")] as const;
      editor.step(() => editor.remove(["b"]));
      expect(at("c")).toMatchObject({ fromId: "a", toId: null });
      expect(ends("c")).toEqual(was[1]);
      editor.undo();
      expect(store.get("c")).toEqual(was[0]);
      write(shape("b", place(300, 200)));
      expect(ends("c")[1].y).toBeGreaterThan(100);
    }
  });

  test("goes along whole when both go one way, its bends with it", () => {
    for (const route of ROUTES) {
      const { arrows, at, write } = open([a, b]);
      write(tie("c", "a", "b", route ? { route } : {}));
      const [from, to] = [placed(at("c"))[0], placed(at("c")).at(-1)] as [Point, Point];
      const bends = [
        { x: 200, y: 200 },
        { x: 240, y: 200 },
      ].map(({ x, y }) => ({ x: x - from.x, y: y - from.y }));
      const end = { x: to.x - from.x, y: to.y - from.y };
      write({ ...at("c"), points: [{ x: 0, y: 0 }, ...bends, end] });
      const was = at("c");
      const path = arrows.path(was).points;
      const by = { x: 30, y: -70 };
      write(movedBy(a, by), movedBy(b, by));
      expect(placed(at("c"))[1]).toEqual({ x: 230, y: 130 });
      const now = arrows.path(at("c")).points;
      expect(now.length).toBe(path.length);
      for (const [index, { x, y }] of now.entries()) {
        expect(x).toBeCloseTo((path[index]?.x ?? 0) + by.x, 6);
        expect(y).toBeCloseTo((path[index]?.y ?? 0) + by.y, 6);
      }
    }
  });

  test("keeps the bends placed by hand when one alone goes", () => {
    const { arrows, at, write } = open([a, b]);
    write(tie("c", "a", "b", { route: "elbow" }));
    const start = placed(at("c"))[0] as Point;
    const bend = (x: number, y: number) => ({ x: x - start.x, y: y - start.y });
    const last = at("c").points.at(-1) as Point;
    write({ ...at("c"), points: [{ x: 0, y: 0 }, bend(100, 250), bend(300, 250), last] });
    for (const to of [place(300, 40), place(500, -100), place(-400, 0)]) {
      write(shape("b", to));
      const { spans } = arrows.path(at("c"));
      expect(spans.some((span) => span.every(({ y }) => y === 250))).toBe(true);
    }
  });

  test("is let go when it alone is dragged, and follows by an end when one alone goes with it", () => {
    const { editor, at, ends, write } = open([a, b]);
    write(tie("c", "a", "b"));
    const input = (x: number, y: number, time: number) => ({
      view: { x, y },
      time,
      shift: false,
      alt: false,
      command: false,
    });
    const drag = (from: Point, by: Point) => {
      editor.press(input(from.x, from.y, 0));
      for (const part of [0.2, 0.5, 0.5, 1]) {
        editor.move(input(from.x + by.x * part, from.y + by.y * part, 1));
      }
      editor.release(input(from.x + by.x, from.y + by.y, 2));
    };
    editor.select(["a", "c"]);
    drag({ x: 50, y: 50 }, { x: 0, y: 200 });
    expect(at("c")).toMatchObject({ fromId: "a", toId: "b" });
    expect(ends("c")[1].x).toBeGreaterThan(260);
    editor.undo();
    const was = ends("c");
    editor.select(["c"]);
    drag({ x: 200, y: 50 }, { x: 10, y: 200 });
    expect(at("c")).toMatchObject({ fromId: null, toId: null });
    expect(ends("c")).toEqual(was.map(({ x, y }) => ({ x: x + 10, y: y + 200 })) as never);
  });

  test("a change that moves nothing changes no arrow", () => {
    const { at, write } = open([a, b]);
    write(tie("c", "a", "b", { route: "elbow" }));
    const was = at("c");
    write({ ...a, color: "#00ff00" });
    expect(at("c")).toBe(was);
  });
});

describe("a bent arrow", () => {
  test("keeps its sides while what it is on trembles", () => {
    const spot = fc.record({
      x: fc.integer({ min: -800, max: 800 }),
      y: fc.integer({ min: -800, max: 800 }),
    });
    const tremble = fc.array(
      fc.record({ x: fc.integer({ min: -3, max: 3 }), y: fc.integer({ min: -3, max: 3 }) }),
      { minLength: 4, maxLength: 12 },
    );
    fc.assert(
      fc.property(spot, tremble, ({ x, y }, steps) => {
        const { store, ends, write } = open([a, shape("b", place(x, y, 160, 90))]);
        write(tie("c", "a", "b", { route: "elbow" }));
        const sides = () =>
          ends("c")
            .map((end, index) => {
              const { middle } = targetOf(store.get(index === 0 ? "a" : "b") as BoardItem);
              return `${Math.sign(Math.round(end.x - middle.x))},${Math.sign(Math.round(end.y - middle.y))}`;
            })
            .join(" ");
        let changes = 0;
        let last = sides();
        for (const by of steps) {
          write(shape("b", place(x + by.x, y + by.y, 160, 90)));
          const now = sides();
          if (now !== last) changes++;
          last = now;
        }
        expect(changes).toBeLessThanOrEqual(1);
      }),
      { numRuns: 300 },
    );
  });

  test("is drawn from its stored start to its stored end, a head on each that has one", () => {
    for (const route of ROUTES) {
      const { arrows, at, ends, write } = open([a, shape("b", place(300, 250))]);
      write(tie("c", "a", "b", { ...(route ? { route } : {}), tail: "arrow" }));
      const path = arrows.path(at("c"));
      expect([path.points[0], path.points.at(-1)]).toEqual(ends("c"));
      const [head, tail] = headsOf(at("c"), path, 14);
      expect([head?.[1], tail?.[1]]).toEqual([ends("c")[1], ends("c")[0]]);
      expect(headsOf({ ...at("c"), head: "none", tail: undefined } as never, path, 14)).toEqual([]);
    }
  });

  test("its words lie along it, and a press on them is for it", () => {
    const { arrows, editor, at, write } = open([a, b]);
    write(tie("c", "a", "b", { label: { text: "oui", at: 0.5 } }));
    expect(arrows.label(at("c"))).toEqual({ x: 170, y: 40, w: 60, h: 20 });
    expect(editor.board.at({ x: 200, y: 58 }, 1)?.id).toBe("c");
  });
});

describe("a board of the real size", () => {
  test("a thousand arrows: those of what moved alone are made again, and fast", () => {
    const items = realBoard();
    const screens = items.filter(({ typeName }) => typeName === "screen");
    const board = open(items);
    const tied = Array.from({ length: 1000 }, (_, n) =>
      tie(`t${n}`, screens[n]?.id ?? null, screens[(n * 7 + 3) % screens.length]?.id ?? null, {
        route: n % 2 === 0 ? "elbow" : "curve",
      }),
    );
    board.write(...tied);
    const before = new Map([...board.store.values()].map((item) => [item.id, item]));
    const moved = screens[10] as BoardItem;
    const began = performance.now();
    for (let step = 1; step <= 100; step++) {
      board.editor.write([movedBy(moved, { x: step, y: step })]);
      for (const { id } of tied) board.arrows.path(board.at(id));
    }
    const each = (performance.now() - began) / 100;
    const changed = [...board.store.values()].filter((item) => before.get(item.id) !== item);
    for (const item of changed) {
      expect(
        item.id === moved.id || (isArrow(item) && [item.fromId, item.toId].includes(moved.id)),
      ).toBe(true);
    }
    expect(changed.length).toBeLessThan(5);
    expect(each).toBeLessThan(8);
  });
});

test("a turned thing keeps the place an arrow points at", () => {
  const { write, ends } = open([a, shape("b", place(300, 0, 200, 200))]);
  write(arrow("c", { x: 104, y: 50 }, { x: 336, y: 50 }, { fromId: "a", toId: "b" }));
  expect(ends("c")[1]).toEqual({ x: 440, y: 100 });
  write(turnedBy(shape("b", place(300, 0, 200, 200)), 90, { x: 400, y: 100 }));
  expect(ends("c")[1].x).toBeCloseTo(400, 6);
  expect(ends("c")[1].y).toBeCloseTo(140, 6);
});
