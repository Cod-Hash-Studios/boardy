import { DEFAULT_LOCALE, LOCALES, type Locale } from "@app/types";
import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { publicEnv } from "@/config/env.public";
import { getPathname } from "@/i18n/navigation";
import type { PublicPage } from "@/i18n/public-pages";

const OPEN_GRAPH_LOCALES: Record<Locale, string> = { fr: "fr_FR", en: "en_US" };

export function pageUrl(page: PublicPage, locale: Locale): string {
  // The compiler cannot match the route union to one route's params. A `PublicPage` carries its own.
  const href = { pathname: page.pathname, params: page.params } as Parameters<
    typeof getPathname
  >[0]["href"];
  const path = getPathname({ href, locale });
  // The default locale's home is the bare origin, which a browser and Next both write without its slash.
  return `${publicEnv.appUrl}${path === "/" ? "" : path}`;
}

/**
 * A page's address in every locale, for `hreflang`. `x-default` is the default locale's, the
 * address with no prefix, which every visitor is served whatever their browser asks.
 */
export function pageLanguages(page: PublicPage): Record<string, string> {
  const languages: Record<string, string> = {};
  for (const locale of LOCALES) languages[locale] = pageUrl(page, locale);
  languages["x-default"] = pageUrl(page, DEFAULT_LOCALE);
  return languages;
}

/**
 * A public page's metadata for search engines and link previews.
 * Its `generateMetadata` returns it, spread with what the page adds.
 */
export async function pageMetadata(page: PublicPage, locale: string): Promise<Metadata> {
  if (!hasLocale(LOCALES, locale)) return {};
  const t = await getTranslations({ locale, namespace: page.meta });
  const app = publicEnv.appName;
  const title = t("title", { app });
  const description = t("description", { app });
  const url = pageUrl(page, locale);
  return {
    // `absolute` skips the root's `%s · {app}` template.
    title: { absolute: title },
    description,
    alternates: { canonical: url, languages: pageLanguages(page) },
    openGraph: {
      type: "website",
      siteName: app,
      title,
      description,
      url,
      locale: OPEN_GRAPH_LOCALES[locale],
      alternateLocale: LOCALES.filter((other) => other !== locale).map(
        (other) => OPEN_GRAPH_LOCALES[other],
      ),
    },
  };
}
