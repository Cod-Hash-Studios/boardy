"use client";

import { SECOND } from "@app/utils/time";
import { useNow } from "next-intl";
import { useFormatter } from "@/hooks/use-formatter";

const TICK_MS = 30 * SECOND;

/**
 * The one caller of `format.relativeTime`. Its clock starts at the request's `now`, so server and browser agree.
 * The clock can lag fresh data, so `ago` writes an instant ahead of it as "now", never as one to come.
 */
export function useRelativeTime(): {
  /** For an instant in the past. */
  ago: (instant: Date | string) => string;
  /** For an instant on either side of now, such as an expiry. */
  until: (instant: Date | string) => string;
} {
  const format = useFormatter();
  const now = useNow({ updateInterval: TICK_MS });
  return {
    ago: (instant) => {
      const date = new Date(instant);
      return format.relativeTime(date, date > now ? date : now);
    },
    until: (instant) => format.relativeTime(new Date(instant), now),
  };
}
