import { expect, test } from "bun:test";
import fc from "fast-check";
import { holds } from "../../src/geometry/bounds";
import { shownBounds } from "../../src/render/camera";
import { LaidArea } from "../../src/render/laid-area";
import { sharpLevel } from "../../src/render/tiles";

const size = { width: 1440, height: 900, dpr: 2 };
const step = fc.record({
  x: fc.integer({ min: -600, max: 600 }),
  y: fc.integer({ min: -600, max: 600 }),
  zoom: fc.constantFrom(0.5, 1),
  isChange: fc.boolean(),
});

test("a layer is laid again when it changed, at another zoom and past what it covers, never else", () => {
  fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 20 }), (steps) => {
      const area = new LaidArea(200);
      let laid: { bounds: ReturnType<typeof shownBounds>; zoom: number } | null = null;
      for (const { isChange, ...camera } of steps) {
        if (isChange) area.clear();
        const seen = shownBounds(camera, size);
        const covers = !isChange && laid?.zoom === camera.zoom && holds(laid.bounds, seen);
        const bounds = area.next(camera, size);
        expect(bounds === null).toBe(covers);
        if (bounds) laid = { bounds, zoom: camera.zoom };
        expect(laid && holds(laid.bounds, seen)).toBe(true);
      }
    }),
  );
});

test("a layer drawn alike over some zooms is laid again past those alone, told by its pixels", () => {
  const area = new LaidArea(200, sharpLevel);
  const at = (zoom: number, dpr = 2) => area.next({ x: 0, y: 0, zoom }, { ...size, dpr });
  expect([area.bounds, area.scale]).toEqual([null, null]);
  const laid = at(0.6);
  expect([area.bounds, area.scale]).toEqual([laid, 1]);
  expect([at(0.8), at(1)]).toEqual([null, null]);
  expect(at(1.1)).not.toBeNull();
  expect([at(1.1, 1) === null, area.scale]).toEqual([false, 1]);
  area.clear();
  expect([area.bounds, area.scale]).toEqual([null, null]);
});
