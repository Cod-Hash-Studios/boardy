import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const BROADCASTS_PATHNAMES = {
  "/admin/notifications": { fr: "/admin/annonces", en: "/admin/notifications" },
  "/admin/notifications/new": {
    fr: "/admin/annonces/nouvelle",
    en: "/admin/notifications/new",
  },
  "/admin/notifications/[id]": { fr: "/admin/annonces/[id]", en: "/admin/notifications/[id]" },
  "/admin/notifications/[id]/edit": {
    fr: "/admin/annonces/[id]/modifier",
    en: "/admin/notifications/[id]/edit",
  },
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
