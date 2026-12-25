import { expect, test } from "bun:test";
import { pathOf } from "../../src/arrows/arrows";
import type { BoardObject } from "../../src/model/board-item";
import { linkAt, type RunMeasure, writtenOf } from "../../src/render/drawing-words";
import type { Drawing, Faces } from "../../src/render/scene";
import { arrow, place, shape } from "../tools/boards";

const FACES: Faces = { plain: { family: "p" }, hand: { family: "h" }, code: { family: "c" } };
/** Letters half as wide as they are high, a bold one as wide. */
const measure: RunMeasure = (text, { bold }, size) => text.length * size * (bold ? 1 : 0.5);
const drawn = (object: BoardObject): Drawing => ({
  object,
  order: 0,
  ink: 0,
  wordsInk: 0x123456,
  ...(object.kind === "arrow" ? { path: pathOf(object, undefined, undefined) } : {}),
});
const written = (object: BoardObject) => {
  const words = writtenOf(drawn(object), FACES, measure);
  if (!words) throw new Error("it has no words");
  const { x, y, writing } = words;
  // Where each stands on the board.
  return { ...words, runs: writing.runs.map((run) => ({ ...run, x: run.x + x, y: run.y + y })) };
};
const note = (text: string, more = {}): BoardObject => ({
  id: "note",
  typeName: "object",
  kind: "note",
  text,
  color: null,
  parentId: null,
  ...place(100, 200, 80, 50),
  ...more,
});

test("a text fills its box line by line, from its left", () => {
  const { runs, writing } = written(note("one\ntwo", { font: "hand" }));
  expect(runs.map(({ text, x, y, face }) => [text, x, y, face.family])).toEqual([
    ["one", 100, 212.5, "h"],
    ["two", 100, 237.5, "h"],
  ]);
  expect([writing.size, writing.ink]).toEqual([20, 0x123456]);
});

test("a part written another way takes its own room, and what follows comes after it", () => {
  const { runs } = written(note("a bold end", { marks: [{ from: 2, to: 6, bold: true }] }));
  expect(runs.map(({ text, x, w, bold }) => [text, x, w, bold])).toEqual([
    ["a ", 100, 20, undefined],
    ["bold", 120, 80, true],
    [" end", 200, 40, undefined],
  ]);
});

test("a shape's words stand about its middle, and turn with it about the shape's own", () => {
  const box = shape("a", place(0, 0, 200, 100), { text: "abcd", angle: 90, align: "start" });
  const { x, y, w, h, angle } = written(box);
  expect(angle).toBe(90);
  // Left of the middle before it is turned, they are above it after.
  expect(Math.round(x + w / 2)).toBe(100);
  expect(y + h / 2).toBeLessThan(40);
});

test("an arrow's words stand along it, one without any has none", () => {
  const line = arrow("a", { x: 0, y: 0 }, { x: 400, y: 0 }, { label: { text: "yes", at: 0.25 } });
  const [run] = written(line).runs;
  expect(run && run.x + run.w / 2).toBe(100);
  expect(run?.y).toBe(0);
  expect(writtenOf(drawn(arrow("b", { x: 0, y: 0 }, { x: 9, y: 0 })), FACES, measure)).toBeNull();
});

test("a point on linked words finds where they lead, on a turned text too", () => {
  const link = "https://example.com";
  const text = note("see this", { marks: [{ from: 4, to: 8, link }] });
  const words = written(text);
  expect(linkAt(words, { x: 150, y: 225 })).toBe(link);
  expect(linkAt(words, { x: 110, y: 225 })).toBeNull();
  expect(linkAt(words, { x: 150, y: 260 })).toBeNull();
  // A half turn about its middle: what was at its right is at its left.
  const half = written({ ...text, angle: 180 } as BoardObject);
  expect(linkAt(half, { x: 130, y: 225 })).toBe(link);
  expect(linkAt(half, { x: 170, y: 225 })).toBeNull();
});
