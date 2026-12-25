import { describe, expect, it } from "bun:test";
import { wallTimeIn } from "@app/utils/calendar";
import { MINUTE, SECOND } from "@app/utils/time";
import fc from "fast-check";
import { insideWindow, quietUntil } from "../../../../src/modules/notifications/quiet-hours";

const ZONES = ["Europe/Paris", "America/Sao_Paulo", "Australia/Lord_Howe", "Asia/Kolkata", "UTC"];

/** The wall-clock minute in `zone`, as `Intl` reads it. */
const minuteOn = (instant: Date, zone: string) => {
  const wall = wallTimeIn(instant, zone);
  return wall.hour * 60 + wall.minute;
};

describe("quietUntil()", () => {
  it("answers null outside the window, and with no quiet hours", () => {
    const noon = new Date("2026-03-10T11:00:00Z");
    expect(quietUntil(noon, null)).toBeNull();
    expect(quietUntil(noon, { timeZone: "Europe/Paris", from: 1320, to: 420 })).toBeNull();
  });

  it("ends a window across midnight on the next day's wall", () => {
    // 23:30 in Paris (winter, UTC+1): the window ends at 07:00 the next morning.
    const end = quietUntil(new Date("2026-01-15T22:30:00Z"), {
      timeZone: "Europe/Paris",
      from: 1320,
      to: 420,
    });
    expect(end?.toISOString()).toBe("2026-01-16T06:00:00.000Z");
  });

  it("ends a window whose end falls in a gap of the clocks at their change, when the wall passes it", () => {
    // Paris skips 02:00-03:00 on 2026-03-29, so a window ending at 02:30 ends at 03:00 on the wall:
    // from then the window no longer holds a new notice, so it holds none made before either.
    const quiet = { timeZone: "Europe/Paris", from: 0, to: 150 };
    const end = quietUntil(new Date("2026-03-28T23:30:00Z"), quiet);
    expect(end?.toISOString()).toBe("2026-03-29T01:00:00.000Z");
    expect(minuteOn(end as Date, "Europe/Paris")).toBe(180);
    expect(quietUntil(end as Date, quiet)).toBeNull();
    expect(quietUntil(new Date((end as Date).getTime() - 1), quiet)).toEqual(end);
  });

  it("on the night the clocks go back, ends at the second reading of its end once the first passed", () => {
    // Paris goes back from 03:00 to 02:00 on 2026-10-25. 01:10Z is the second 02:10, and
    // the window to 02:30 ends at the second 02:30, 01:30Z.
    const now = new Date("2026-10-25T01:10:00Z");
    expect(insideWindow(minuteOn(now, "Europe/Paris"), 1320, 150)).toBe(true);
    expect(quietUntil(now, { timeZone: "Europe/Paris", from: 1320, to: 150 })?.toISOString()).toBe(
      "2026-10-25T01:30:00.000Z",
    );
  });

  it("never answers an instant inside the window, nor one past its end, for any zone, window and instant", () => {
    const generated = fc.record({
      zone: fc.constantFrom(...ZONES),
      from: fc.integer({ min: 0, max: 1439 }),
      to: fc.integer({ min: 0, max: 1439 }),
      // 2025 to 2027 covers a clock change in each zone that has them.
      at: fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2027, 11, 31) }),
    });
    fc.assert(
      fc.property(generated, ({ zone, from, to, at }) => {
        fc.pre(from !== to);
        const now = new Date(at);
        const end = quietUntil(now, { timeZone: zone, from, to });
        if (!insideWindow(minuteOn(now, zone), from, to)) return end === null;
        if (end === null) return false;
        // After now and the first instant outside the window: the second before is inside, a gap's too.
        const before = new Date(end.getTime() - SECOND);
        return (
          end > now &&
          end.getTime() - now.getTime() <= 26 * 60 * MINUTE &&
          !insideWindow(minuteOn(end, zone), from, to) &&
          (insideWindow(minuteOn(before, zone), from, to) || before <= now)
        );
      }),
      { seed: 20261122, numRuns: 2000 },
    );
  });
});
