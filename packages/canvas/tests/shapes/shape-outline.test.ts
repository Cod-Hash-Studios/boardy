import { expect, test } from "bun:test";
import fc from "fast-check";
import { shapeOutline } from "../../src/shapes/shape-outline";
import { outlineOf } from "../../src/tools/outline";
import { place, setUp, shape } from "../tools/boards";

const rounded = fc.record({
  shape: fc.constantFrom("rectangle" as const, "diamond" as const),
  w: fc.integer({ min: 1, max: 900 }),
  h: fc.integer({ min: 1, max: 900 }),
  angle: fc.integer({ min: -179, max: 180 }),
});

test("rounded corners stay in the sharp shape, lose little of it, and turn with it", () => {
  fc.assert(
    fc.property(rounded, fc.double({ min: 0, max: 1, noNaN: true }), (look, part) => {
      const sharp = shape("a", place(10, 20, look.w, look.h), look);
      const outline = shapeOutline({ ...sharp, round: true });
      if (!outline) throw new Error("A rounded shape has an outline of its own");
      const whole = outlineOf(sharp);
      for (const [point] of outline.sides()) expect(whole.distanceTo(point)).toBeLessThan(1e-6);
      // The middle of each side of the sharp one is still on it.
      for (const [from, to] of whole.sides()) {
        const at = 0.3 + part * 0.4;
        const point = { x: from.x + (to.x - from.x) * at, y: from.y + (to.y - from.y) * at };
        expect(outline.distanceTo(point)).toBeLessThan(1e-6);
      }
    }),
  );
});

test("a diamond's corners are cut half as much as a rectangle's curve would", () => {
  const outline = shapeOutline(
    shape("a", place(0, 0, 400, 400), { round: true, shape: "diamond" }),
  );
  // A cubic whose two handles are the corner passes an eighth of the way in, over a quarter of a side.
  expect(outline?.distanceTo({ x: 200, y: 12.5 })).toBeLessThan(0.2);
});

test("a press where a corner was cut goes through; any other item is left to its own outline", () => {
  const card = shape("a", place(100, 100, 200, 200), { round: true });
  const { hand, selected } = setUp([card], { outlines: [shapeOutline] });
  hand.click(102, 102);
  expect(selected()).toEqual([]);
  hand.click(115, 115);
  expect(selected()).toEqual(["a"]);
  expect(shapeOutline(shape("b", place(0, 0)))).toBeNull();
  expect(shapeOutline(shape("c", place(0, 0), { round: true, shape: "ellipse" }))).toBeNull();
  expect(shapeOutline(shape("d", place(0, 0, 50, 0), { round: true }))).toBeNull();
});
