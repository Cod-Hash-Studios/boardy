import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const ACCOUNT_PATHNAMES = {
  "/account": { fr: "/compte", en: "/account" },
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
