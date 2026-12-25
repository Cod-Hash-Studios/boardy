import { expect, test } from "bun:test";
import {
  drawnAt,
  thicknessOf,
  thinAt,
  weightAt,
  widthAt,
  widthOf,
} from "../../src/shapes/line-width";

test("a line with no width chosen stands near two pixels on screen, in one of the page's widths", () => {
  const seen = [0.75, 0.5, 0.25, 0.09, 0.02].map((zoom) => {
    const width = thicknessOf(widthAt(zoom));
    expect(Number.isInteger(Math.log2(width))).toBe(true);
    return width * zoom;
  });
  expect(Math.min(...seen)).toBeGreaterThanOrEqual(1.4);
  expect(Math.max(...seen)).toBeLessThanOrEqual(3);
});

test("a line says the width chosen for it, a thin one says none, and one never chosen takes its zoom's", () => {
  expect([1, 2, 4, 8, 256].map(widthOf)).toEqual([
    {},
    { width: 2 },
    { width: 4 },
    { width: 2, unit: 4 },
    { width: 4, unit: 64 },
  ]);
  expect(drawnAt(0.09, { color: "#e5484d", width: 1 })).toEqual({ color: "#e5484d" });
  expect(drawnAt(0.09, { width: 4, unit: 2 })).toEqual({ width: 2, unit: 4 });
  expect(drawnAt(0.09, {})).toEqual(widthAt(0.09));
});

test("a width reads as thin, bold or extra bold at the zoom it is seen at", () => {
  expect([1, 0.5, 0.09].map(thinAt)).toEqual([1, 2, 8]);
  expect([1, 2, 4].map((width) => weightAt(width, 1))).toEqual([1, 2, 4]);
  expect([8, 16, 32].map((width) => weightAt(width, 0.09))).toEqual([1, 2, 4]);
  // Drawn far out and seen at full size, as bold as there is; drawn close and seen far out, as thin.
  expect([weightAt(32, 1), weightAt(1, 0.09)]).toEqual([4, 1]);
});
