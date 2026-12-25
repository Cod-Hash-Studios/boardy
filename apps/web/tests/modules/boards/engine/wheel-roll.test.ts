import { afterEach, beforeEach, describe, expect, it, type Mock, spyOn } from "bun:test";
import type { ViewMotion } from "@/modules/boards/engine/view-motion";
import { WheelRoll } from "@/modules/boards/engine/wheel-roll";

// Made for each test: once reset, a spy no longer answers what it is given next.
let clock: Mock<typeof performance.now>;
beforeEach(() => {
  clock = spyOn(performance, "now");
});
afterEach(() => clock.mockRestore());

/** A wheel begun in a page whose screen left the pointer since, each of its turns so long. */
function rolled(turns: readonly number[], everyMs = 16) {
  const frame = document.createElement("iframe");
  const camera = { x: 0, y: 0, zoom: 1 };
  const motion = { camera, zoom: 1, aheadOf: (at: { x: number; y: number }) => at };
  const at = { x: 0, y: 0, w: 400, h: 400 };
  const roll = new WheelRoll(
    document.createElement("div"),
    motion as unknown as ViewMotion,
    60_000,
    {
      pageOf: () => ({ frame, at }),
      left: () => {},
      returned: () => {},
    },
  );
  turns.forEach((by, n) => {
    clock.mockReturnValue(1000 + n * everyMs);
    roll.turn("a", by, { clientX: 200, clientY: 200 }, new DOMRect(0, 0, 400, 400), false);
  });
  camera.x = 5000;
  roll.follow();
  roll.follow();
  const wasAway = roll.isAway("a");
  roll.rest();
  const isOver = roll.id === null;
  roll.dispose();
  return { wasAway, isOver };
}

describe("a wheel begun in a page, once the view rests away from its screen", () => {
  it("is over when it died away, as a trackpad's does once the fingers left it", () => {
    const run = Array.from({ length: 40 }, (_, n) => 60 * 0.9 ** n);
    expect(rolled(run)).toEqual({ wasAway: true, isOver: true });
    // The browser gives two turns as one now and then.
    const paired = run.flatMap((by, n) => (n % 2 ? [] : [by + (run[n + 1] ?? 0)]));
    expect(rolled(paired, 32)).toEqual({ wasAway: true, isOver: true });
  });

  it("goes on when the fingers only stopped, still on the trackpad: its page keeps the next turns", () => {
    const even = Array.from({ length: 30 }, () => 40);
    for (const stopped of [even, [...even, 30, 12, 4, 1], [50, 50, 30, 12, 4, 1]])
      expect(rolled(stopped)).toEqual({ wasAway: true, isOver: false });
  });
});
