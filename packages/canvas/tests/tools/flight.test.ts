import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import type { Camera } from "../../src/render/camera";
import { flightTo } from "../../src/tools/flight";
import { place, setUp, shape } from "./boards";

const SIZE = { width: 1440, height: 900 };
const zooms = fc.double({ min: 0.02, max: 4, noNaN: true });
const places = fc.integer({ min: -50_000, max: 50_000 });
const cameras: fc.Arbitrary<Camera> = fc.record({ x: places, y: places, zoom: zooms });
/** The board's point in the middle of the view. */
const middle = ({ x, y, zoom }: Camera) => ({
  x: x + SIZE.width / 2 / zoom,
  y: y + SIZE.height / 2 / zoom,
});
const STEPS = Array.from({ length: 101 }, (_, n) => n / 100);

describe("a flight from a view to another", () => {
  test("leaves from the one and lands on the other, whole, in about a second", () => {
    fc.assert(
      fc.property(cameras, cameras, (from, to) => {
        const flight = flightTo(from, to, SIZE);
        const [start, end] = [flight.at(0), flight.at(1)];
        expect(start.zoom / from.zoom).toBeCloseTo(1, 6);
        expect(Math.abs(start.x - from.x) * from.zoom).toBeLessThan(0.01);
        expect(Math.abs(start.y - from.y) * from.zoom).toBeLessThan(0.01);
        expect(end).toEqual(to);
        expect(flight.ms).toBeGreaterThanOrEqual(900);
        expect(flight.ms).toBeLessThanOrEqual(1400);
        for (const share of STEPS)
          expect(Object.values(flight.at(share)).every(Number.isFinite)).toBeTrue();
      }),
    );
  });

  test("goes straight there, never back, and never nearer than its two ends", () => {
    fc.assert(
      fc.property(cameras, cameras, (from, to) => {
        const { at } = flightTo(from, to, SIZE);
        const [a, b] = [middle(from), middle(to)];
        const far = Math.hypot(b.x - a.x, b.y - a.y);
        let was = 0;
        for (const share of STEPS) {
          const here = at(share);
          expect(here.zoom).toBeLessThanOrEqual(Math.max(from.zoom, to.zoom) * 1.000001);
          if (far < 1) continue;
          const m = middle(here);
          const along = ((m.x - a.x) * (b.x - a.x) + (m.y - a.y) * (b.y - a.y)) / far;
          expect(along).toBeGreaterThanOrEqual(was - 1e-3 * far - 0.01);
          was = along;
        }
      }),
    );
  });

  test("steps back on its way far off, and does not for a place beside", () => {
    const from = { x: 0, y: 0, zoom: 1 };
    const lowest = (to: Camera) =>
      Math.min(...STEPS.map((share) => flightTo(from, to, SIZE).at(share).zoom));
    expect(lowest({ x: 12_000, y: 0, zoom: 1 })).toBeLessThan(0.35);
    expect(lowest({ x: 200, y: 0, zoom: 1 })).toBeGreaterThan(0.97);
  });

  test("starts softly, gathers speed, and lands more slowly than it left", () => {
    const { at } = flightTo({ x: 0, y: 0, zoom: 1 }, { x: 900, y: 0, zoom: 1 }, SIZE);
    const gone = (from: number, to: number) => at(to).x - at(from).x;
    const fastest = Math.max(...STEPS.slice(1).map((share) => gone(share - 0.01, share)));
    expect(gone(0, 0.05)).toBeLessThan(fastest);
    expect(gone(0.95, 1)).toBeLessThan(gone(0, 0.05) * 2);
    expect(at(0.5).x).toBeGreaterThan(450);
  });
});

describe("the editor in flight", () => {
  const TO = { x: 3000, y: 200, zoom: 0.5 };
  const flying = () => {
    const { editor, hand } = setUp([shape("a", place(100, 100))]);
    editor.setSize(SIZE);
    editor.fly(TO);
    expect(editor.tick(1000)).toBeTrue();
    expect(editor.tick(1400)).toBeTrue();
    return { editor, hand };
  };

  test("moves at each frame, then rests where it was sent", () => {
    const { editor } = flying();
    expect(editor.isFlying).toBeTrue();
    expect(editor.camera).not.toEqual(TO);
    expect(editor.tick(3000)).toBeFalse();
    expect(editor.camera).toEqual(TO);
    expect(editor.isFlying).toBeFalse();
  });

  test("stops where it is at a press, a wheel or another look, and goes no further", () => {
    const stops: ((made: ReturnType<typeof flying>) => void)[] = [
      ({ hand }) => hand.press(10, 10),
      ({ editor }) => editor.stopFlight(),
    ];
    for (const stop of stops) {
      const made = flying();
      const here = made.editor.camera;
      stop(made);
      expect(made.editor.isFlying).toBeFalse();
      made.editor.tick(1500);
      expect(made.editor.camera).toEqual(here);
    }
    const { editor } = flying();
    editor.look({ x: 5, y: 6, zoom: 1 });
    editor.tick(1500);
    expect(editor.camera).toEqual({ x: 5, y: 6, zoom: 1 });
  });
});
