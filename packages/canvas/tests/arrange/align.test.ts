import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { arrange } from "../../src/arrange/align";
import { arrow, place, section, setUp, shape, snapshot } from "../tools/boards";

const at = fc.record({
  x: fc.integer({ min: -900, max: 900 }),
  y: fc.integer({ min: -900, max: 900 }),
  w: fc.integer({ min: 1, max: 300 }),
  h: fc.integer({ min: 1, max: 300 }),
});

describe("lining up", () => {
  test("puts every side on the outermost, or every middle on the middle", () => {
    fc.assert(
      fc.property(fc.array(at, { minLength: 2, maxLength: 8 }), (boxes) => {
        const ids = boxes.map((_, n) => `s${n}`);
        const lay = (how: Parameters<typeof arrange>[1]) => {
          const { editor, store } = setUp(boxes.map((box, n) => shape(`s${n}`, box)));
          editor.select(ids);
          arrange(editor, how);
          return [...store.values()];
        };
        const left = Math.min(...boxes.map(({ x }) => x));
        const right = Math.max(...boxes.map(({ x, w }) => x + w));
        const bottom = Math.max(...boxes.map(({ y, h }) => y + h));
        for (const { x } of lay("left")) expect(x).toBe(left);
        for (const { x, w } of lay("right")) expect(x + w).toBe(right);
        for (const { y, h } of lay("bottom")) expect(y + h).toBe(bottom);
        for (const { x, w } of lay("center")) {
          expect(Math.abs(x + w / 2 - (left + right) / 2)).toBeLessThanOrEqual(0.5);
          expect(Number.isInteger(x)).toBe(true);
        }
      }),
    );
  });

  test("brings along what a section holds, moves a group whole, and is one step", () => {
    const { editor, store } = setUp([
      section("z", place(300, 0, 200, 200)),
      shape("in", place(320, 20), { parentId: "z" }),
      shape("g1", place(100, 300), { group: ["g"] }),
      shape("g2", place(250, 300), { group: ["g"] }),
      shape("stays", place(700, 600), { locked: true }),
      shape("a", place(50, 700)),
    ]);
    const before = snapshot(store);
    editor.select(["z", "in", "g1", "g2", "stays", "a"]);
    arrange(editor, "left");
    const xs = Object.fromEntries([...store.values()].map(({ id, x }) => [id, x]));
    expect(xs).toEqual({ z: 50, in: 70, g1: 50, g2: 200, stays: 700, a: 50 });
    editor.undo();
    expect(snapshot(store)).toEqual(before);
  });

  test("lines up one thing alone in its section, and leaves it alone on the page", () => {
    const { editor, store } = setUp([
      section("z", place(0, 0, 500, 500)),
      shape("in", place(20, 20), { parentId: "z" }),
      shape("out", place(800, 20)),
    ]);
    editor.select(["in"]);
    arrange(editor, "center");
    expect(store.get("in")?.x).toBe(200);
    editor.select(["out"]);
    arrange(editor, "center");
    expect(store.get("out")?.x).toBe(800);
  });

  test("lines up those of a group entered, and leaves a bound arrow to what it is bound to", () => {
    const { editor, store } = setUp([
      shape("a", place(0, 0), { group: ["g"] }),
      shape("b", place(50, 200), { group: ["g"] }),
      arrow("to", { x: -300, y: 50 }, { x: 80, y: 80 }, { toId: "a" }),
    ]);
    editor.select(["a", "b"], "g");
    arrange(editor, "left");
    expect(store.get("b")?.x).toBe(0);
    editor.select(["a", "b", "to"], "g");
    arrange(editor, "left");
    expect(store.get("b")?.x).toBe(0);
    expect(store.get("to")?.x).toBe(-300);
  });
});

describe("spacing evenly", () => {
  test("leaves the same gap everywhere, to the pixel, the two ends staying", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(at, fc.integer({ min: 0, max: 200 })), { minLength: 3, maxLength: 9 }),
        (made) => {
          let next = 0;
          const boxes = made.map(([box, gap]) => {
            const x = next;
            next += box.w + gap;
            return { ...box, x };
          });
          const { editor, store } = setUp(boxes.map((box, n) => shape(`s${n}`, box)));
          editor.select(boxes.map((_, n) => `s${n}`));
          arrange(editor, "spread-x");
          const laid = boxes.map((_, n) => store.get(`s${n}`) ?? place(0, 0));
          const gaps = laid.slice(1).map((one, n) => {
            const last = laid[n] ?? one;
            return one.x - last.x - last.w;
          });
          expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
          expect(laid[0]?.x).toBe(0);
          expect(laid.at(-1)?.x).toBe(boxes.at(-1)?.x);
          const once = snapshot(store);
          arrange(editor, "spread-x");
          expect(snapshot(store)).toEqual(once);
        },
      ),
    );
  });

  test("asks for three", () => {
    const { editor, store } = setUp([shape("a", place(0, 0)), shape("b", place(500, 0))]);
    editor.select(["a", "b"]);
    arrange(editor, "spread-x");
    expect(store.get("b")?.x).toBe(500);
  });
});
