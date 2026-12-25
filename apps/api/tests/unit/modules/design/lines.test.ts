import { expect, it } from "bun:test";
import { linesChanged } from "../../../../src/modules/design/lines";

const text = (...lines: string[]) => lines.join("\n");

it("DSG-18: tells the lines taken out and put in, where they stand now", () => {
  expect(linesChanged("a\nb\nc", "a\nb\nc")).toEqual([]);
  expect(linesChanged(text("a", "b", "c", "d"), text("a", "x", "c", "d", "e"))).toEqual([
    { line: 2, before: ["b"], after: ["x"] },
    { line: 5, before: [], after: ["e"] },
  ]);
  expect(linesChanged(text("a", "b", "c"), text("a", "c"))).toEqual([
    { line: 2, before: ["b"], after: [] },
  ]);
});

it("DSG-18: a line only pushed aside by what wraps it is the same", () => {
  expect(
    linesChanged(text("<p>", "  a", "</p>"), text("<div>", "  <p>", "    a", "  </p>", "</div>")),
  ).toEqual([
    { line: 1, before: [], after: ["<div>"] },
    { line: 5, before: [], after: ["</div>"] },
  ]);
});

it("DSG-18: two long files with nothing in common are one change, told at once", () => {
  const long = (mark: string) => Array.from({ length: 5000 }, (_, i) => `${mark}${i}`).join("\n");
  const [one, ...others] = linesChanged(long("a"), long("b"));
  expect([one?.line, one?.before.length, one?.after.length, others.length]).toEqual([
    1, 5000, 5000, 0,
  ]);
});
