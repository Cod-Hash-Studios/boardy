import { minuteWindow } from "./minute-window";

/**
 * Requests of the last 15 minutes. Durations go into a fixed histogram per
 * minute, so a flood of requests holds only fifteen small arrays.
 */
export interface RequestCounts {
  last15min: number;
  status5xx: number;
  /** The bucket's upper bound, or the longest duration past the last bound. */
  p95Ms: number | null;
}

export const DURATION_BOUNDS_MS = [
  5, 10, 25, 50, 100, 250, 500, 1000, 2000, 2500, 5000, 10000,
] as const;

const fresh = () => ({
  count: 0,
  status5xx: 0,
  buckets: new Array<number>(DURATION_BOUNDS_MS.length + 1).fill(0),
  longestMs: 0,
});

export function requestTally() {
  const window = minuteWindow(fresh);
  return {
    note(status: number, durationMs: number, at: Date = new Date()): void {
      const bucket = window.at(at);
      bucket.count += 1;
      if (status >= 500) bucket.status5xx += 1;
      const index = DURATION_BOUNDS_MS.findIndex((bound) => durationMs <= bound);
      const slot = index === -1 ? DURATION_BOUNDS_MS.length : index;
      bucket.buckets[slot] = (bucket.buckets[slot] ?? 0) + 1;
      bucket.longestMs = Math.max(bucket.longestMs, durationMs);
    },
    read(now: Date = new Date()): RequestCounts {
      const minutes = window.within(now);
      const total = fresh();
      for (const minute of minutes) {
        total.count += minute.count;
        total.status5xx += minute.status5xx;
        minute.buckets.forEach((count, index) => {
          total.buckets[index] = (total.buckets[index] ?? 0) + count;
        });
        total.longestMs = Math.max(total.longestMs, minute.longestMs);
      }
      return { last15min: total.count, status5xx: total.status5xx, p95Ms: p95(total) };
    },
  };
}

function p95({ count, buckets, longestMs }: ReturnType<typeof fresh>): number | null {
  if (count === 0) return null;
  const rank = Math.ceil(count * 0.95);
  let seen = 0;
  for (const [index, bound] of DURATION_BOUNDS_MS.entries()) {
    seen += buckets[index] ?? 0;
    if (seen >= rank) return bound;
  }
  return Math.round(longestMs);
}

export const processRequests = requestTally();
