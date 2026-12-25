import { minuteWindow } from "./minute-window";

/** Errors of the last 15 minutes, noted by each app's `reportError()` so each report counts once. */
export interface ErrorCounts {
  last15min: number;
  /** ISO 8601, or `null` when none was reported. */
  lastErrorAt: string | null;
}

export function errorTally() {
  const window = minuteWindow(() => ({ count: 0 }));
  let lastErrorAt: Date | null = null;
  return {
    note(at: Date = new Date()): void {
      window.at(at).count += 1;
      if (!lastErrorAt || at > lastErrorAt) lastErrorAt = at;
    },
    read(now: Date = new Date()): ErrorCounts {
      const last15min = window.within(now).reduce((sum, { count }) => sum + count, 0);
      return { last15min, lastErrorAt: lastErrorAt?.toISOString() ?? null };
    },
    buckets: () => window.size(),
  };
}

type ErrorTally = ReturnType<typeof errorTally>;

/**
 * Kept on `globalThis` because Next.js bundles `instrumentation.ts` apart from
 * the route that reads the count. A module-level value would read 0 there.
 */
const PROCESS_ERRORS = Symbol.for("@app/utils/error-tally");
const holder = globalThis as { [PROCESS_ERRORS]?: ErrorTally };
holder[PROCESS_ERRORS] ??= errorTally();
export const processErrors: ErrorTally = holder[PROCESS_ERRORS];
