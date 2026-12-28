import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const BOARDS_PATHNAMES = {
  // BRD-49: the boards last changed, whatever their project, as Figma's recent files.
  "/recents": "/recents",
  "/boards/[boardId]": "/boards/[boardId]",
  "/boards/[boardId]/play": "/boards/[boardId]/play",
  // BRD-41: a board by its public link, for anyone, signed out.
  "/shared/[token]": "/shared/[token]",
  // PRO-09: its prototype, for the same people.
  "/shared/[token]/play": "/shared/[token]/play",
  // BRD-71: a published prototype, for anyone who holds its address.
  "/p/[token]": "/p/[token]",
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
