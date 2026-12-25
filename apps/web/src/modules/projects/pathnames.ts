import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const PROJECTS_PATHNAMES = {
  "/projects/[projectId]": { fr: "/projets/[projectId]", en: "/projects/[projectId]" },
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
