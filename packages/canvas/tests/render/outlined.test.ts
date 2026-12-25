import { expect, test } from "bun:test";
import { Geometry } from "../../src/geometry/geometry";
import { MAX_OUTLINED, outlined } from "../../src/render/outlined";

const row = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    Geometry.rectangle({ x: index * 100, y: 0, w: 80, h: 50 }, true),
  );

test("each selected object in view is outlined, and none out of it", () => {
  const selected = row(1000);
  expect(outlined(selected, { x: 250, y: -10, w: 200, h: 100 })).toEqual(selected.slice(2, 5));
});

test("too many in view share one frame, about all that is selected", () => {
  const selected = row(MAX_OUTLINED + 50);
  const seen = { x: 0, y: 0, w: (MAX_OUTLINED + 1) * 100, h: 50 };
  const [frame, ...others] = outlined(selected, seen);
  expect(others).toEqual([]);
  expect(frame?.bounds).toEqual({ x: 0, y: 0, w: (MAX_OUTLINED + 49) * 100 + 80, h: 50 });
  expect(outlined(selected, { ...seen, w: MAX_OUTLINED * 100 })).toHaveLength(MAX_OUTLINED);
});
