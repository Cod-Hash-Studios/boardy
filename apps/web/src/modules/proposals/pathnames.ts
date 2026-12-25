import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const PROPOSALS_PATHNAMES = {
  // PRP-19: some proposals by a client's link, signed out.
  "/opinion/[token]": { fr: "/avis/[token]", en: "/opinion/[token]" },
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
