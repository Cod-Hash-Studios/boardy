import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const DESIGN_PATHNAMES = {
  "/boards/[boardId]/components": {
    fr: "/tableaux/[boardId]/composants",
    en: "/boards/[boardId]/components",
  },
  "/boards/[boardId]/dev": {
    fr: "/tableaux/[boardId]/dev",
    en: "/boards/[boardId]/dev",
  },
  "/boards/[boardId]/survey": {
    fr: "/tableaux/[boardId]/releve",
    en: "/boards/[boardId]/survey",
  },
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
