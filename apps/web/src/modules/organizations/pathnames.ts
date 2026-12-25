import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const ORGANIZATIONS_PATHNAMES = {
  "/organization": { fr: "/organisation", en: "/organization" },
  "/invitations/[id]": "/invitations/[id]",
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
