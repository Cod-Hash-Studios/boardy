import { expect, test } from "bun:test";
import fc from "fast-check";
import type { Note } from "../../src/model/board-item";
import { labelSizeOf, type MeasureOf, withWords, wordsOf } from "../../src/shapes/worded";
import { wordsIn } from "../../src/shapes/words";
import { radians } from "../../src/tools/outline";
import { arrow, place, shape } from "../tools/boards";

/** Letters half as wide as they are high, a bold one as wide. */
const measureOf: MeasureOf =
  ({ marks = [], size = 20 }) =>
  (part, from) => {
    const isBold = (at: number) =>
      marks.some((mark) => mark.bold && mark.from <= at && mark.to > at);
    const units = Array.from({ length: part.length }, (_, at) => (isBold(from + at) ? 1 : 0.5));
    return units.reduce((width, unit) => width + unit * size, 0);
  };
const note = (more: Partial<Note> = {}): Note => ({
  ...{ id: "n", typeName: "object", kind: "note", color: null, parentId: null },
  ...{ text: "one", ...place(100, 200, 30, 23) },
  ...more,
});
const said = (text: string) => ({ text, marks: [] });

test("a text takes the size of its words, its lines as high as they were", () => {
  expect(withWords(note(), said("one\nlonger"), measureOf)).toMatchObject(place(100, 200, 60, 46));
  const bold = withWords(
    note(),
    { text: "ab", marks: [{ from: 1, to: 2, bold: true }] },
    measureOf,
  );
  expect(bold).toMatchObject({ w: 30, marks: [{ from: 1, to: 2, bold: true }] });
  expect(withWords(note({ text: "", font: "hand" }), said("a"), measureOf).h).toBe(25);
  expect("marks" in withWords(bold, said("ab"), measureOf)).toBe(false);
});

test("a shape grows until its words fit, and no further than it was once they are gone", () => {
  const look = fc.constantFrom("rectangle", "ellipse", "diamond" as const);
  const side = fc.integer({ min: 30, max: 300 });
  const words = fc.string({ unit: fc.constantFrom("a", "bcd", " ", "\n", "-"), maxLength: 60 });
  fc.assert(
    fc.property(look, side, side, words, (kind, w, h, text) => {
      const one = shape("a", place(0, 0, w, h), { shape: kind });
      const grown = withWords(one, said(text), measureOf);
      if (grown.kind !== "shape") throw new Error("It is a shape still");
      expect(grown.h).toBeGreaterThanOrEqual(h);
      const lines = wordsIn(grown, measureOf(grown));
      expect(lines.some((line) => line.text.endsWith("…"))).toBe(false);
      if (text.trim() !== "") expect(lines.length).toBeGreaterThan(0);
      expect(withWords(grown, said(""), measureOf, h)).toEqual(one);
    }),
  );
});

test("a turned one keeps its corner where it is seen", () => {
  const cornerOf = ({ x, y, w, h, angle = 0 }: Note) => {
    const [cos, sin] = [Math.cos(radians(angle)), Math.sin(radians(angle))];
    return [
      x + w / 2 - (cos * w) / 2 + (sin * h) / 2,
      y + h / 2 - (sin * w) / 2 - (cos * h) / 2,
    ] as const;
  };
  fc.assert(
    fc.property(fc.integer({ min: -180, max: 180 }), (angle) => {
      const was = note({ angle });
      const now = withWords(was, said("one two three\nfour"), measureOf) as Note;
      const [x, y] = cornerOf(was);
      const [nowX, nowY] = cornerOf(now);
      expect(Math.hypot(nowX - x, nowY - y)).toBeLessThan(1e-6);
    }),
  );
});

test("an arrow wears words as its label, where it had it, and is bare with none", () => {
  const bare = arrow("a", { x: 0, y: 0 }, { x: 100, y: 0 });
  const labelled = withWords({ ...bare, label: { text: "no", at: 0.3 } }, said("yes"), measureOf);
  expect(labelled).toEqual({ ...bare, label: { text: "yes", at: 0.3 } });
  expect(wordsOf(labelled)).toEqual({ text: "yes", marks: [] });
  expect(withWords(labelled, said(""), measureOf)).toEqual(bare);
  expect(labelSizeOf({ ...bare, label: { text: "yes\nno" } }, measureOf)).toEqual({ w: 30, h: 50 });
  expect(labelSizeOf(bare, measureOf)).toEqual({ w: 0, h: 0 });
});
