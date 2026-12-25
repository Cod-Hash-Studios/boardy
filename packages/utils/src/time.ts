/** Milliseconds, the unit `Date` and timers count in. Write `15 * MINUTE`, never a raw factor. */
export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function secondsOf(ms: number): number {
  return Math.round(ms / SECOND);
}

export function before(now: Date, ms: number): Date {
  return new Date(now.getTime() - ms);
}
