import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const STATS_PATHNAMES = {
  "/admin/stats": "/admin/stats",
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
