import { LOCALES, localePrefix } from "@app/types";
import type { MetadataRoute } from "next";
import { publicEnv } from "@/config/env.public";
import { PUBLIC_PAGES } from "@/i18n/public-pages";
import { type AppPathname, routing } from "@/i18n/routing";

// Sign-in stays open so crawlers read its `noindex`. Every other route stays closed until it joins `PUBLIC_PAGES`.
const PUBLIC: readonly AppPathname[] = [...PUBLIC_PAGES.map((page) => page.pathname), "/login"];

// `/invitations/[id]` gives `/invitations/`, a prefix that covers every id.
function crawlPrefix(pathname: string): string {
  const dynamic = pathname.indexOf("/[");
  return dynamic === -1 ? pathname : `${pathname.slice(0, dynamic)}/`;
}

export default function robots(): MetadataRoute.Robots {
  const disallow = new Set<string>(["/api/"]);
  for (const [canonical, localized] of Object.entries(routing.pathnames)) {
    if (PUBLIC.includes(canonical as AppPathname)) continue;
    // One rule per locale, never `/*/admin`, which would also close `/fr/blog/admin-tips`; the
    // default locale's pages carry no prefix, so its rule is the path itself.
    for (const locale of LOCALES) {
      const form = typeof localized === "string" ? localized : localized[locale];
      disallow.add(`${localePrefix(locale)}${crawlPrefix(form)}`);
    }
  }

  // `/fr/factures` already covers `/fr/factures/`, so the longer rule is dropped.
  const rules = [...disallow]
    .filter((path) => !(path.endsWith("/") && disallow.has(path.slice(0, -1))))
    .sort();

  return {
    rules: [{ userAgent: "*", allow: "/", disallow: rules }],
    sitemap: `${publicEnv.appUrl}/sitemap.xml`,
    host: new URL(publicEnv.appUrl).host,
  };
}
