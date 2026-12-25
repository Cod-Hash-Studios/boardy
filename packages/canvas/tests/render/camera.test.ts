import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { holds } from "../../src/geometry/bounds";
import {
  type Camera,
  MAX_ZOOM,
  MIN_ZOOM,
  shownBounds,
  toBoard,
  toView,
  zoomAt,
} from "../../src/render/camera";

const coordinate = fc.double({ min: -1e5, max: 1e5, noNaN: true });
const point = fc.record({ x: coordinate, y: coordinate });
const camera: fc.Arbitrary<Camera> = fc.record({
  x: coordinate,
  y: coordinate,
  zoom: fc.double({ min: MIN_ZOOM, max: MAX_ZOOM, noNaN: true }),
});
const anchor = fc.record({
  x: fc.double({ min: 0, max: 4000, noNaN: true }),
  y: fc.double({ min: 0, max: 4000, noNaN: true }),
});

describe("the camera", () => {
  test("a point goes to the view and back to where it was", () => {
    fc.assert(
      fc.property(camera, point, (from, at) => {
        const back = toBoard(from, toView(from, at));
        expect(back.x).toBeCloseTo(at.x, 4);
        expect(back.y).toBeCloseTo(at.y, 4);
      }),
    );
  });

  test("a zoom keeps the point under the pointer under it, within the zoom's bounds", () => {
    fc.assert(
      fc.property(
        camera,
        anchor,
        fc.double({ min: 0, max: 100, noNaN: true }),
        (from, at, zoom) => {
          const next = zoomAt(from, at, zoom);
          expect(next.zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
          expect(next.zoom).toBeLessThanOrEqual(MAX_ZOOM);
          const moved = toView(next, toBoard(from, at));
          expect(moved.x).toBeCloseTo(at.x, 3);
          expect(moved.y).toBeCloseTo(at.y, 3);
        },
      ),
    );
  });

  test("a margin only ever widens what is shown", () => {
    fc.assert(
      fc.property(camera, fc.double({ min: 0, max: 1000, noNaN: true }), (from, margin) => {
        const size = { width: 1200, height: 800, dpr: 2 };
        expect(holds(shownBounds(from, size, margin), shownBounds(from, size))).toBe(true);
      }),
    );
  });
});
