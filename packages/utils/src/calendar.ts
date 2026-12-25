import { type CalendarDay, partsOf } from "@app/types";
import { DAY, SECOND } from "./time";

/*
 * Wall time and calendar days in a time zone. A day is what a wall calendar
 * in that zone shows, with no zone of its own.
 *
 * When clocks go forward, a wall time can fall in a gap and never be shown.
 * When they go back, it can repeat an hour apart. A day lasts 23, 24 or 25
 * hours and may not start at midnight, so use `dayStartIn()` for its start.
 */

export type WallTime = {
  year: number;
  /** 1–12. */
  month: number;
  /** 1–31. */
  day: number;
  hour: number;
  minute: number;
  second?: number;
};

export type WallTimeResolution =
  | { kind: "exact"; instant: Date }
  /**
   * `earlier` reads it with the offset after the change, `later` with the offset before, and
   * `transition` is the change itself: the first instant whose wall time is past the gap.
   */
  | { kind: "gap"; earlier: Date; later: Date; transition: Date }
  | { kind: "repeat"; earlier: Date; later: Date };

/**
 * Temporal's names. `compatible` takes the later reading of a gap, which is
 * what a person setting 02:30 that night meant, and the earlier of a repeat.
 */
export type Disambiguation = "compatible" | "earlier" | "later";

const formatters = new Map<string, Intl.DateTimeFormat>();

function wallFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      calendar: "gregory",
      numberingSystem: "latn",
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      era: "short",
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

/** Throws a `RangeError` for a zone the runtime does not know. */
export function wallTimeIn(instant: Date, zone: string): Required<WallTime> {
  const parts: Record<string, string> = {};
  for (const { type, value } of wallFormatter(zone).formatToParts(instant)) parts[type] = value;
  const year = Number(parts.year);
  return {
    // Before year 1 the formatter writes the era's year: 1 BC is year 0.
    year: parts.era === "BC" || parts.era === "B" ? 1 - year : year,
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

function asUtc({ year, month, day, hour, minute, second = 0 }: WallTime): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

function offsetAt(at: number, zone: string): number {
  // The formatter writes whole seconds, so milliseconds must not count as offset.
  const whole = at - (((at % SECOND) + SECOND) % SECOND);
  return asUtc(wallTimeIn(new Date(whole), zone)) - whole;
}

function sameWall(a: WallTime, b: WallTime): boolean {
  return asUtc(a) === asUtc(b);
}

/**
 * Reads the offsets a day before and a day after. That is right for any zone
 * whose offset changes at most once in two days, which holds for every zone since 1970.
 */
export function resolveWallTime(wall: WallTime, zone: string): WallTimeResolution {
  const local = asUtc(wall);
  const before = offsetAt(local - DAY, zone);
  const after = offsetAt(local + DAY, zone);
  const readings = [...new Set([local - before, local - after])].filter((at) =>
    sameWall(wallTimeIn(new Date(at), zone), wall),
  );
  if (readings.length === 1) return { kind: "exact", instant: new Date(readings[0] as number) };
  if (readings.length === 2) {
    const [earlier, later] = readings.sort((a, b) => a - b) as [number, number];
    return { kind: "repeat", earlier: new Date(earlier), later: new Date(later) };
  }
  const earlier = local - after;
  const later = local - before;
  return {
    kind: "gap",
    earlier: new Date(earlier),
    later: new Date(later),
    transition: new Date(changeBetween(earlier, later, after, zone)),
  };
}

/** The first whole second in `(from, to]` whose offset is `after`, by halving: a gap spans at most a day. */
function changeBetween(from: number, to: number, after: number, zone: string): number {
  let low = Math.floor(from / SECOND);
  let high = Math.ceil(to / SECOND);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (offsetAt(middle * SECOND, zone) === after) high = middle;
    else low = middle;
  }
  return high * SECOND;
}

export function instantIn(
  wall: WallTime,
  zone: string,
  disambiguation: Disambiguation = "compatible",
): Date {
  const resolved = resolveWallTime(wall, zone);
  if (resolved.kind === "exact") return resolved.instant;
  if (disambiguation === "earlier") return resolved.earlier;
  if (disambiguation === "later") return resolved.later;
  return resolved.kind === "gap" ? resolved.later : resolved.earlier;
}

function padded(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

function dayOfWall({ year, month, day }: Pick<WallTime, "year" | "month" | "day">): CalendarDay {
  return `${padded(year, 4)}-${padded(month, 2)}-${padded(day, 2)}` as CalendarDay;
}

export function dayIn(instant: Date, zone: string): CalendarDay {
  return dayOfWall(wallTimeIn(instant, zone));
}

/** Counts calendar days, whatever a zone's clocks do. */
export function addDays(day: CalendarDay, count: number): CalendarDay {
  const moved = new Date(asUtc({ ...partsOf(day), hour: 0, minute: 0 }) + count * DAY);
  return dayOfWall({
    year: moved.getUTCFullYear(),
    month: moved.getUTCMonth() + 1,
    day: moved.getUTCDate(),
  });
}

/** Where clocks go forward at midnight (America/Santiago), the day starts at the first time shown. */
export function dayStartIn(day: CalendarDay, zone: string): Date {
  return instantIn({ ...partsOf(day), hour: 0, minute: 0 }, zone, "compatible");
}

/** `end` is excluded: the next day's start. */
export function dayBoundsIn(day: CalendarDay, zone: string): { start: Date; end: Date } {
  return { start: dayStartIn(day, zone), end: dayStartIn(addDays(day, 1), zone) };
}

export function dayLengthIn(day: CalendarDay, zone: string): number {
  const { start, end } = dayBoundsIn(day, zone);
  return end.getTime() - start.getTime();
}
