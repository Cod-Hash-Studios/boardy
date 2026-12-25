import { afterAll, beforeAll, expect, test } from "bun:test";
import fc from "fast-check";
import { MAX_ZOOM, MIN_ZOOM, originOf, toView } from "../../src/render/camera";
import { GroundLayer, groundStep } from "../../src/render/ground-layer";

const { document: before } = globalThis;
let made = 0;

beforeAll(() => {
  const ink = { scale() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {} };
  const createElement = () => {
    made++;
    return { width: 0, height: 0, getContext: () => ink };
  };
  globalThis.document = { createElement } as unknown as Document;
});
afterAll(() => {
  globalThis.document = before;
});

const zooms = fc.double({ min: MIN_ZOOM, max: MAX_ZOOM, noNaN: true });

test("the marks stand on the board's own steps, never close to one another", () => {
  fc.assert(
    fc.property(zooms, (zoom) => {
      const step = groundStep(zoom);
      const every = Math.log2(step / (20 * zoom));
      expect(step).toBeGreaterThanOrEqual(16);
      expect(Math.abs(every - Math.round(every))).toBeLessThan(1e-9);
      if (every > 0.5) expect(step).toBeLessThan(32);
    }),
  );
});

test("a mark is on the board's zero wherever it is looked at from", () => {
  const far = fc.double({ min: -1e5, max: 1e5, noNaN: true });
  const size = { width: 1000, height: 800, dpr: 2 };
  for (const ground of ["dots", "grid"] as const) {
    const layer = new GroundLayer(0x666666, size.dpr);
    layer.setGround(ground);
    fc.assert(
      fc.property(far, far, zooms, (x, y, zoom) => {
        const camera = { x, y, zoom };
        layer.place(camera, size, originOf(camera, size));
        const step = groundStep(zoom);
        const { tilePosition, tileScale, texture } = layer.view;
        expect(Math.abs(texture.width * tileScale.x - step)).toBeLessThan(1e-6);
        const mark = tilePosition.x + (ground === "dots" ? step / 2 : 0);
        const steps = (mark - toView(camera, { x: 0, y: 0 }).x) / step;
        // The board's zero is on a whole device pixel: half of one away at most.
        expect(Math.abs(steps - Math.round(steps)) * step).toBeLessThan(0.26);
      }),
    );
    layer.destroy();
  }
});

test("a zoom there and back makes each picture once, a plain ground none", () => {
  const size = { width: 1000, height: 800, dpr: 1 };
  const layer = new GroundLayer(0, 1);
  const zoomed = () => {
    for (let zoom = 0.05; zoom < 1; zoom *= 1.01)
      layer.place({ x: 0, y: 0, zoom }, size, { x: 0, y: 0 });
  };
  made = 0;
  zoomed();
  expect(made).toBe(0);
  layer.setGround("dots");
  zoomed();
  const once = made;
  zoomed();
  expect(once).toBeLessThan(20);
  expect(made).toBe(once);
  layer.destroy();
});
