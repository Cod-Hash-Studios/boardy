import { describe, expect, test } from "bun:test";
import { type CalendarDay, daysInMonth, isCalendarDay, isTimeZone } from "@app/types";
import fc from "fast-check";
import {
  addDays,
  dayBoundsIn,
  dayIn,
  dayLengthIn,
  dayStartIn,
  instantIn,
  resolveWallTime,
  wallTimeIn,
} from "../src/calendar";
import { DAY, HOUR, MINUTE } from "../src/time";

const at = (iso: string) => new Date(iso);
const iso = (date: Date) => date.toISOString();
const wall = (day: CalendarDay, hour: number, minute = 0) => {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return { year, month, day: date, hour, minute };
};

describe("the day in a zone", () => {
  test("is the day its wall shows, not the day in UTC", () => {
    // 23:30 UTC on 31 December is already the new year in Paris, still the old one in New York.
    const instant = at("2026-12-31T23:30:00Z");
    expect(dayIn(instant, "UTC")).toBe("2026-12-31");
    expect(dayIn(instant, "Europe/Paris")).toBe("2027-01-01");
    expect(dayIn(at("2027-01-01T03:30:00Z"), "America/New_York")).toBe("2026-12-31");
    // A half-hour zone turns at 18:30 UTC.
    expect(dayIn(at("2026-06-15T18:29:59Z"), "Asia/Kolkata")).toBe("2026-06-15");
    expect(dayIn(at("2026-06-15T18:30:00Z"), "Asia/Kolkata")).toBe("2026-06-16");
  });

  test("is the same on both sides of a change of the clocks", () => {
    expect(dayIn(at("2026-03-29T00:59:59Z"), "Europe/Paris")).toBe("2026-03-29");
    expect(dayIn(at("2026-03-29T01:00:00Z"), "Europe/Paris")).toBe("2026-03-29");
    expect(dayIn(at("2026-03-29T21:59:59Z"), "Europe/Paris")).toBe("2026-03-29");
    expect(dayIn(at("2026-03-29T22:00:00Z"), "Europe/Paris")).toBe("2026-03-30");
  });

  test("lasts 23 hours when the clocks go forward, 25 when they go back, 24 otherwise", () => {
    expect(dayLengthIn("2026-03-29", "Europe/Paris")).toBe(23 * HOUR);
    expect(dayLengthIn("2026-10-25", "Europe/Paris")).toBe(25 * HOUR);
    expect(dayLengthIn("2026-03-08", "America/New_York")).toBe(23 * HOUR);
    expect(dayLengthIn("2026-11-01", "America/New_York")).toBe(25 * HOUR);
    expect(dayLengthIn("2026-03-29", "Asia/Tokyo")).toBe(24 * HOUR);
    expect(dayLengthIn("2026-03-29", "Asia/Kolkata")).toBe(24 * HOUR);
    // Lord Howe goes back half an hour.
    expect(dayLengthIn("2026-04-05", "Australia/Lord_Howe")).toBe(24 * HOUR + 30 * MINUTE);
  });

  test("starts at midnight, or where midnight is skipped, at the first time its wall shows", () => {
    expect(iso(dayStartIn("2026-03-29", "Europe/Paris"))).toBe("2026-03-28T23:00:00.000Z");
    expect(iso(dayStartIn("2026-11-01", "America/New_York"))).toBe("2026-11-01T04:00:00.000Z");
    expect(iso(dayStartIn("2026-06-16", "Asia/Kolkata"))).toBe("2026-06-15T18:30:00.000Z");
    // Santiago's clocks go from 00:00 to 01:00 on 6 September 2026: the day starts at 01:00, 04:00 UTC.
    const start = dayStartIn("2026-09-06", "America/Santiago");
    expect(iso(start)).toBe("2026-09-06T04:00:00.000Z");
    expect(wallTimeIn(start, "America/Santiago")).toMatchObject({ day: 6, hour: 1, minute: 0 });
    expect(dayBoundsIn("2026-09-05", "America/Santiago").end.getTime()).toBe(start.getTime());
  });

  test("every instant falls between the bounds of its own day, in every zone", () => {
    const zones = ["Europe/Paris", "America/New_York", "Asia/Tokyo", "Asia/Kolkata", "UTC"];
    fc.assert(
      fc.property(
        fc.date({
          min: at("1990-01-01T00:00:00Z"),
          max: at("2040-01-01T00:00:00Z"),
          noInvalidDate: true,
        }),
        fc.constantFrom(...zones),
        (instant, zone) => {
          const { start, end } = dayBoundsIn(dayIn(instant, zone), zone);
          return start.getTime() <= instant.getTime() && instant.getTime() < end.getTime();
        },
      ),
    );
  });
});

describe("a wall time in a zone", () => {
  test("names one instant on an ordinary day", () => {
    expect(resolveWallTime(wall("2026-07-01", 9, 30), "Europe/Paris")).toEqual({
      kind: "exact",
      instant: at("2026-07-01T07:30:00Z"),
    });
    expect(iso(instantIn(wall("2026-07-01", 9, 30), "Asia/Kolkata"))).toBe(
      "2026-07-01T04:00:00.000Z",
    );
    expect(iso(instantIn(wall("2026-07-01", 9, 30), "Asia/Tokyo"))).toBe(
      "2026-07-01T00:30:00.000Z",
    );
  });

  test("in the gap names none, and is read on either side of it", () => {
    // Paris skips from 02:00 to 03:00 on 29 March 2026.
    const paris = resolveWallTime(wall("2026-03-29", 2, 30), "Europe/Paris");
    expect(paris).toEqual({
      kind: "gap",
      earlier: at("2026-03-29T00:30:00Z"),
      later: at("2026-03-29T01:30:00Z"),
      // 03:00 on the wall, the clocks' change.
      transition: at("2026-03-29T01:00:00Z"),
    });
    // The compatible reading is what the wall shows once the clocks moved on: 03:30.
    const compatible = instantIn(wall("2026-03-29", 2, 30), "Europe/Paris");
    expect(wallTimeIn(compatible, "Europe/Paris")).toMatchObject({ hour: 3, minute: 30 });
    expect(instantIn(wall("2026-03-29", 2, 30), "Europe/Paris", "earlier").getTime()).toBe(
      at("2026-03-29T00:30:00Z").getTime(),
    );
    // New York skips from 02:00 to 03:00 on 8 March 2026.
    expect(resolveWallTime(wall("2026-03-08", 2, 15), "America/New_York").kind).toBe("gap");
    expect(iso(instantIn(wall("2026-03-08", 2, 15), "America/New_York"))).toBe(
      "2026-03-08T07:15:00.000Z",
    );
    // The edges of the gap exist: 01:59 and 03:00.
    expect(resolveWallTime(wall("2026-03-29", 1, 59), "Europe/Paris").kind).toBe("exact");
    expect(resolveWallTime(wall("2026-03-29", 3, 0), "Europe/Paris").kind).toBe("exact");
  });

  test("in the repeat names two instants an hour apart, the compatible reading the first", () => {
    // Paris shows 02:00 to 03:00 twice on 25 October 2026.
    expect(resolveWallTime(wall("2026-10-25", 2, 30), "Europe/Paris")).toEqual({
      kind: "repeat",
      earlier: at("2026-10-25T00:30:00Z"),
      later: at("2026-10-25T01:30:00Z"),
    });
    expect(iso(instantIn(wall("2026-10-25", 2, 30), "Europe/Paris"))).toBe(
      "2026-10-25T00:30:00.000Z",
    );
    expect(iso(instantIn(wall("2026-10-25", 2, 30), "Europe/Paris", "later"))).toBe(
      "2026-10-25T01:30:00.000Z",
    );
    // New York shows 01:00 to 02:00 twice on 1 November 2026.
    expect(resolveWallTime(wall("2026-11-01", 1, 30), "America/New_York")).toEqual({
      kind: "repeat",
      earlier: at("2026-11-01T05:30:00Z"),
      later: at("2026-11-01T06:30:00Z"),
    });
    expect(resolveWallTime(wall("2026-11-01", 2, 0), "America/New_York").kind).toBe("exact");
  });

  test("never has a gap or a repeat in a zone without changes", () => {
    for (const zone of ["Asia/Tokyo", "Asia/Kolkata", "UTC"])
      for (const day of ["2026-03-08", "2026-03-29", "2026-10-25", "2026-11-01"] as const)
        for (const hour of [0, 1, 2, 3])
          expect(resolveWallTime(wall(day, hour, 30), zone).kind).toBe("exact");
  });

  test("an instant's own wall time names it again, in every zone", () => {
    const zones = ["Europe/Paris", "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe"];
    fc.assert(
      fc.property(
        fc
          .integer({ min: 0, max: 50 * 365 })
          .chain((days) =>
            fc
              .integer({ min: 0, max: DAY / MINUTE - 1 })
              .map((minutes) => [days, minutes] as const),
          )
          .map(([days, minutes]) => new Date(Date.UTC(2000, 0, 1) + days * DAY + minutes * MINUTE)),
        fc.constantFrom(...zones),
        (instant, zone) => {
          const resolved = resolveWallTime(wallTimeIn(instant, zone), zone);
          if (resolved.kind === "exact") return resolved.instant.getTime() === instant.getTime();
          return (
            resolved.kind === "repeat" &&
            [resolved.earlier.getTime(), resolved.later.getTime()].includes(instant.getTime())
          );
        },
      ),
    );
  });
});

describe("calendar days", () => {
  test("a day that exists is one, a 30 February or another shape is not", () => {
    expect(isCalendarDay("2028-02-29")).toBe(true);
    expect(isCalendarDay("2026-02-29")).toBe(false);
    expect(isCalendarDay("2026-02-30")).toBe(false);
    expect(isCalendarDay("2026-13-01")).toBe(false);
    expect(isCalendarDay("2026-1-01")).toBe(false);
    expect(isCalendarDay("2026-01-01T00:00")).toBe(false);
    expect(daysInMonth(2100, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
  });

  test("days are added on the calendar, across a month, a year and a change of the clocks", () => {
    expect(addDays("2026-03-28", 1)).toBe("2026-03-29");
    expect(addDays("2026-03-29", 1)).toBe("2026-03-30");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });

  test("a zone is one the runtime knows", () => {
    expect(isTimeZone("Europe/Paris")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
  });
});
