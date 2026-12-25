import { partsOf } from "@app/types";
import { addDays, dayIn, resolveWallTime, wallTimeIn } from "@app/utils/calendar";

/** Minutes of the day in the person's zone. `from` past `to` crosses midnight. */
export interface QuietHours {
  timeZone: string;
  from: number;
  to: number;
}

const MINUTES_IN_HOUR = 60;

function minuteOfDay(instant: Date, zone: string): number {
  const wall = wallTimeIn(instant, zone);
  return wall.hour * MINUTES_IN_HOUR + wall.minute;
}

/** The window is `[from, to)`. */
export function insideWindow(m: number, from: number, to: number): boolean {
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/**
 * `null` when `now` is outside the quiet hours. An end inside a DST gap is
 * the clocks' change, the first instant the wall shows past it, as
 * `insideWindow()` reads it. An end shown twice on the fall-back night is
 * whichever reading is still to come.
 */
export function quietUntil(now: Date, quiet: QuietHours | null): Date | null {
  if (!quiet) return null;
  const { timeZone, from, to } = quiet;
  const m = minuteOfDay(now, timeZone);
  if (!insideWindow(m, from, to)) return null;
  const today = dayIn(now, timeZone);
  const endDay = from > to && m >= from ? addDays(today, 1) : today;
  const wall = {
    ...partsOf(endDay),
    hour: Math.floor(to / MINUTES_IN_HOUR),
    minute: to % MINUTES_IN_HOUR,
  };
  const end = resolveWallTime(wall, timeZone);
  if (end.kind === "exact") return end.instant > now ? end.instant : null;
  if (end.kind === "gap") return end.transition > now ? end.transition : null;
  if (end.earlier > now) return end.earlier;
  return end.later > now ? end.later : null;
}
