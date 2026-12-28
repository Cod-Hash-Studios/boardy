import { DEFAULT_LOCALE, LOCALES, registry } from "@app/types";
import { defineRouting } from "next-intl/routing";
import { ACCOUNT_PATHNAMES } from "../modules/account/pathnames";
import { AUTH_PATHNAMES } from "../modules/auth/pathnames";
import { BOARDS_PATHNAMES } from "../modules/boards/pathnames";
import { BROADCASTS_PATHNAMES } from "../modules/broadcasts/pathnames";
import { DESIGN_PATHNAMES } from "../modules/design/pathnames";
import { LIBRARY_PATHNAMES } from "../modules/library/pathnames";
import { NOTIFICATIONS_PATHNAMES } from "../modules/notifications/pathnames";
import { ORGANIZATIONS_PATHNAMES } from "../modules/organizations/pathnames";
import { PROJECTS_PATHNAMES } from "../modules/projects/pathnames";
import { PROPOSALS_PATHNAMES } from "../modules/proposals/pathnames";
import { START_PATHNAMES } from "../modules/start/pathnames";
import { STATS_PATHNAMES } from "../modules/stats/pathnames";
import { USERS_PATHNAMES } from "../modules/users/pathnames";

/**
 * Adds `Secure` in production (ASVS 5.0, 3.3.1), which next-intl leaves off.
 * Outside production the key is omitted: next-intl writes `secure: false` as `Secure` too.
 */
export function localeCookieFor(production: boolean) {
  return production
    ? ({ name: "NEXT_LOCALE", sameSite: "lax", secure: true } as const)
    : ({ name: "NEXT_LOCALE", sameSite: "lax" } as const);
}

export const routing = defineRouting({
  locales: LOCALES,
  defaultLocale: DEFAULT_LOCALE,
  // The default locale's pages carry no prefix (`/login`), any other's its own.
  localePrefix: "as-needed",
  // The address alone says the language: `/` is the default's for every browser, never a
  // redirect by its `Accept-Language` or by a cookie (the owner's choice, 2026-12-08).
  localeDetection: false,
  localeCookie: localeCookieFor(process.env.NODE_ENV === "production"),
  // Public pages name their own alternates (`lib/seo.ts`). The proxy's `Link` header
  // would name a translation for pages that exist in one language only.
  alternateLinks: false,
  // The platform's pages, then one line per module from its `modules/<m>/pathnames.ts`.
  pathnames: registry("PATHNAMES", {
    platform: {
      "/": "/",
      "/dashboard": "/dashboard",
      "/admin": "/admin",
      // The settings, one surface over the app composed of the account's and the organization's parts.
      "/settings": "/settings",
      "/settings/profile": "/settings/profile",
      "/settings/preferences": "/settings/preferences",
      "/settings/notifications": "/settings/notifications",
      "/settings/organization": "/settings/organization",
      "/settings/members": "/settings/members",
      "/settings/agents": "/settings/agents",
      // AGT-03: where a connector's client sends its person; one address, which the API names.
      "/oauth/authorize": "/oauth/authorize",
      // Where the desktop app sends its person to sign in: one address, `DESKTOP_AUTHORIZE_PAGE`.
      "/desktop/authorize": "/desktop/authorize",
      // What an agent's address opens in the desktop app, else in this browser (docs/desktop.md, "Links").
      "/open/[boardId]": "/open/[boardId]",
      "/open/[boardId]/play": "/open/[boardId]/play",
      "/settings/activity": "/settings/activity",
      "/settings/archives": "/settings/archives",
      // No legal path may start like a closed route's, as robots.txt closes every path under a prefix.
      "/legal": "/legal",
      "/privacy": "/privacy",
      "/terms": "/terms",
      "/delete-account": "/delete-account",
      "/cookies": "/cookies",
      "/download": "/download",
      // Hands a deletion asked from the native app back to it.
      "/app/delete-account": "/app/delete-account",
      // The kit's catalogue, on a local stack alone.
      "/kit": "/kit",
    },
    auth: AUTH_PATHNAMES,
    account: ACCOUNT_PATHNAMES,
    organizations: ORGANIZATIONS_PATHNAMES,
    notifications: NOTIFICATIONS_PATHNAMES,
    users: USERS_PATHNAMES,
    start: START_PATHNAMES,
    stats: STATS_PATHNAMES,
    broadcasts: BROADCASTS_PATHNAMES,
    projects: PROJECTS_PATHNAMES,
    proposals: PROPOSALS_PATHNAMES,
    boards: BOARDS_PATHNAMES,
    library: LIBRARY_PATHNAMES,
    design: DESIGN_PATHNAMES,
  }),
});

export type AppPathname = keyof typeof routing.pathnames;
