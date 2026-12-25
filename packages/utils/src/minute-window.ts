import { MINUTE } from "./time";

/**
 * One bucket per minute, so a flood holds fifteen buckets rather than one
 * entry per event. One thread alone reads and writes it, so it needs no lock.
 */
export const WINDOW_MINUTES = 15;

export function minuteWindow<T>(fresh: () => T) {
  const perMinute = new Map<number, T>();
  const minuteOf = (at: Date) => Math.floor(at.getTime() / MINUTE);
  const forget = (now: Date) => {
    const oldest = minuteOf(now) - WINDOW_MINUTES + 1;
    for (const minute of perMinute.keys()) if (minute < oldest) perMinute.delete(minute);
  };
  return {
    at(at: Date): T {
      const minute = minuteOf(at);
      let bucket = perMinute.get(minute);
      if (!bucket) {
        bucket = fresh();
        perMinute.set(minute, bucket);
      }
      forget(at);
      return bucket;
    },
    within(now: Date): T[] {
      forget(now);
      return [...perMinute.values()];
    },
    size: () => perMinute.size,
  };
}
