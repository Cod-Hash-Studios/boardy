/*
 * A calendar day as the wire writes it, `YYYY-MM-DD`, with no zone of its own, and the
 * checks a request's schema runs on a day or a zone. What a day is in a zone lives in
 * `@app/utils/calendar`.
 */

export type CalendarDay = `${number}-${number}-${number}`;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** `month` runs 1–12. The Gregorian rule, so no `Date` reads a zone. */
export function daysInMonth(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return month === 2 && leap ? 29 : (MONTH_DAYS[month - 1] ?? 0);
}

/** Refuses days that do not exist, such as 30 February. */
export function isCalendarDay(text: string): text is CalendarDay {
  const hit = ISO_DAY.exec(text);
  if (!hit) return false;
  const [year, month, day] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function partsOf(day: CalendarDay): { year: number; month: number; day: number } {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return { year, month, day: date };
}

/** The day of the month is kept where the target month has it, else clamped. */
export function monthsBefore(day: CalendarDay, months: number): CalendarDay {
  const parts = partsOf(day);
  const index = parts.year * 12 + (parts.month - 1) - months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const date = Math.min(parts.day, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}` as CalendarDay;
}

/** An IANA zone the runtime knows. */
export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
