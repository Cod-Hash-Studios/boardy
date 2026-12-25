import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import type { Shape } from "../../src/model/board-item";
import { wordsBox, wordsIn } from "../../src/shapes/words";
import { outlineOf } from "../../src/tools/outline";
import { place, shape } from "../tools/boards";

/** Each unit of a text is 10 wide. */
const measure = (part: string) => part.length * 10;
const says = (one: Shape) => wordsIn(one, measure).map(({ text }) => text);
/** Room for `w` characters across and `h` lines. */
const card = (w: number, h: number, text: string, more: Partial<Shape> = {}) =>
  shape("a", place(0, 0, w * 10 + 17, h * 25 + 17), { text, ...more });

describe("the words of a shape", () => {
  test("stay inside its outline, in order, whatever they are and whatever its size", () => {
    const text = fc.string({ unit: fc.constantFrom("a", "b", " ", "\n", "漢", "。", "👩‍💻", "-") });
    const side = fc.integer({ min: 1, max: 400 });
    const kind = fc.constantFrom("rectangle", "ellipse", "diamond" as const);
    fc.assert(
      fc.property(text, side, side, kind, (words, w, h, look) => {
        const one = shape("a", place(30, 40, w, h), { shape: look, text: words, size: 16 });
        const whole = outlineOf(one, true);
        const lines = wordsIn(one, measure);
        let read = 0;
        for (const line of lines) {
          expect(line.from).toBeGreaterThanOrEqual(read);
          expect(words.slice(read, line.from).trim()).toBe("");
          const said = line.text.endsWith("…") ? line.text.slice(0, -1) : line.text;
          expect(words.slice(line.from)).toStartWith(said);
          read = line.from + said.length;
          // One character wider than the shape is the only thing that may stand out of it.
          if (line.w > wordsBox(one).w) continue;
          for (const x of [line.x, line.x + line.w]) {
            for (const y of [line.y, line.y + 20]) {
              expect(whole.distanceTo({ x, y })).toBeLessThan(1e-6);
            }
          }
        }
        if (lines.length > 0 && !lines.at(-1)?.text.endsWith("…")) {
          expect(words.slice(read).trim()).toBe("");
        }
      }),
    );
  });

  test("break between words, in a word too long for a line, and at a line of its own", () => {
    expect(says(card(10, 5, "one two three"))).toEqual(["one two", "three"]);
    expect(says(card(5, 5, "a wonderful day"))).toEqual(["a", "wonde", "rful", "day"]);
    expect(says(card(10, 5, "one\n\ntwo"))).toEqual(["one", "", "two"]);
    expect(says(card(3, 5, "漢字。漢字"))).toEqual(["漢字。", "漢字"]);
  });

  test("end in an ellipsis where the height does, never past the width", () => {
    expect(says(card(8, 2, "one two three four"))).toEqual(["one two", "three…"]);
    expect(says(card(7, 1, "one two three"))).toEqual(["one tw…"]);
    expect(says(card(7, 0, "one two three"))).toEqual([]);
  });

  test("stand about its middle, or at the side chosen", () => {
    const one = card(10, 3, "four");
    expect(wordsIn(one, measure)).toEqual([{ text: "four", from: 0, x: 38.5, y: 33.5, w: 40 }]);
    expect(wordsIn({ ...one, align: "start" }, measure)[0]?.x).toBe(8.5);
    expect(wordsIn({ ...one, align: "end" }, measure)[0]?.x).toBe(68.5);
  });
});
