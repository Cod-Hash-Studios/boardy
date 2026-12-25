import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const NOTIFICATIONS_PATHNAMES = {
  "/notifications": "/notifications",
  "/notifications/unsubscribe": "/notifications/unsubscribe",
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
