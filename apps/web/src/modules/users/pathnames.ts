import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const USERS_PATHNAMES = {
  "/admin/users": { fr: "/admin/utilisateurs", en: "/admin/users" },
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
