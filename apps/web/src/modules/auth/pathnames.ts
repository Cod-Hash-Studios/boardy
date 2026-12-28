import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const AUTH_PATHNAMES = {
  "/login": "/login",
  "/onboarding": { en: "/welcome" },
  "/nothing-open": "/nothing-open",
  // A local stack's alone: not translated.
  "/dev-login": "/dev-login",
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
