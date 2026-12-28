import type { Locale } from "@app/types";

/** Localized forms for `routing.pathnames`. The proxy loads this on the edge, so it imports types only. */
export const BROADCASTS_PATHNAMES = {
  "/admin/notifications": "/admin/notifications",
  "/admin/notifications/new": "/admin/notifications/new",
  "/admin/notifications/[id]": "/admin/notifications/[id]",
  "/admin/notifications/[id]/edit": "/admin/notifications/[id]/edit",
} as const satisfies Record<`/${string}`, string | Record<Locale, string>>;
