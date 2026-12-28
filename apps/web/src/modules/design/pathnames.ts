import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const DESIGN_PATHNAMES = {
  "/boards/[boardId]/components": "/boards/[boardId]/components",
  "/boards/[boardId]/dev": "/boards/[boardId]/dev",
  "/boards/[boardId]/survey": "/boards/[boardId]/survey",
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
