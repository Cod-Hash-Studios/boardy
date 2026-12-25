import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const BOARDS_PATHNAMES = {
  // BRD-49: the boards last changed, whatever their project, as Figma's recent files.
  "/recents": { fr: "/recents", en: "/recents" },
  "/boards/[boardId]": { fr: "/tableaux/[boardId]", en: "/boards/[boardId]" },
  "/boards/[boardId]/play": { fr: "/tableaux/[boardId]/jouer", en: "/boards/[boardId]/play" },
  // BRD-41: a board by its public link, for anyone, signed out.
  "/shared/[token]": { fr: "/partage/[token]", en: "/shared/[token]" },
  // PRO-09: its prototype, for the same people.
  "/shared/[token]/play": { fr: "/partage/[token]/jouer", en: "/shared/[token]/play" },
  // BRD-71: a published prototype, for anyone who holds its address.
  "/p/[token]": { fr: "/p/[token]", en: "/p/[token]" },
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
