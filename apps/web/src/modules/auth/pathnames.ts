import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const AUTH_PATHNAMES = {
  "/login": { fr: "/connexion", en: "/login" },
  "/onboarding": { fr: "/bienvenue", en: "/welcome" },
  "/nothing-open": { fr: "/rien-d-ouvert", en: "/nothing-open" },
  // A local stack's alone: not translated.
  "/dev-login": "/dev-login",
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
