import { describe, expect, it } from "bun:test";
import {
  dragOpacity,
  releaseVelocity,
  rubberband,
  shouldDismiss,
  springCurve,
  springState,
} from "@/lib/motion";

/** The spec's values (`globals.css`), as a test's own: the thresholds' behaviour, not their figures, is under test. */
const TOKENS = { dismissDistance: 0.35, dismissVelocity: 500 };
const SPRING = { damping: 1, response: 0.4 };
const FLICK = { damping: 0.85, response: 0.35 };

describe("a dragged view's release", () => {
  it("leaves past a third of its width, however slowly let go", () => {
    expect(shouldDismiss({ offset: 140, velocity: 0, width: 400 }, TOKENS)).toBe(true);
    expect(shouldDismiss({ offset: 139, velocity: 0, width: 400 }, TOKENS)).toBe(false);
  });

  it("leaves short of the distance when thrown toward the edge fast enough", () => {
    expect(shouldDismiss({ offset: 30, velocity: 500, width: 400 }, TOKENS)).toBe(true);
    expect(shouldDismiss({ offset: 30, velocity: 499, width: 400 }, TOKENS)).toBe(false);
  });

  it("stays when the finger was bringing it back, or never took it right", () => {
    expect(shouldDismiss({ offset: 300, velocity: -501, width: 400 }, TOKENS)).toBe(false);
    expect(shouldDismiss({ offset: 0, velocity: 900, width: 400 }, TOKENS)).toBe(false);
    expect(shouldDismiss({ offset: -20, velocity: 900, width: 400 }, TOKENS)).toBe(false);
  });

  it("reads the finger's velocity over its last 100 ms, not the whole drag", () => {
    // A slow start, then 100 px in the last 100 ms: 1000 px/s.
    const samples = [
      { x: 0, t: 0 },
      { x: 10, t: 400 },
      { x: 60, t: 450 },
      { x: 110, t: 500 },
    ];
    expect(releaseVelocity(samples)).toBe(1000);
    expect(releaseVelocity([{ x: 40, t: 10 }])).toBe(0);
    expect(releaseVelocity([])).toBe(0);
  });

  it("fades the view toward 0.6 across its width, and resists past its left edge", () => {
    expect(dragOpacity(0, 400)).toBe(1);
    expect(dragOpacity(200, 400)).toBeCloseTo(0.8);
    expect(dragOpacity(800, 400)).toBeCloseTo(0.6);
    expect(Math.abs(rubberband(-100, 400))).toBeLessThan(100);
    expect(rubberband(-100, 400)).toBeLessThan(0);
  });
});

describe("the spring a release hands its velocity to", () => {
  it("starts where the view is, at the finger's velocity, and settles on its target", () => {
    const start = springState(SPRING, 120, 400, 900, 0);
    expect(start.value).toBe(120);
    expect(start.velocity).toBeCloseTo(900);
    expect(springState(SPRING, 120, 400, 900, 1).value).toBeCloseTo(400, 0);
  });

  it("never overshoots critically damped, and overshoots a little after a flick", () => {
    const path = (spring: typeof SPRING) =>
      Array.from({ length: 60 }, (_, frame) => springState(spring, 0, 100, 0, frame / 60).value);
    expect(Math.max(...path(SPRING))).toBeLessThanOrEqual(100);
    const peak = Math.max(...path(FLICK));
    expect(peak).toBeGreaterThan(100);
    expect(peak).toBeLessThan(102);
  });

  it("is drawn as a CSS curve from 0 to 1", () => {
    const curve = springCurve(SPRING, 0.5);
    expect(curve.startsWith("linear(0, ")).toBe(true);
    expect(curve.endsWith(", 1)")).toBe(true);
  });
});
