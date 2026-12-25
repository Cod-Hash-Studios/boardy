import { LOCALES } from "@app/types";
import type { MetadataRoute } from "next";
import { PUBLIC_PAGES } from "@/i18n/public-pages";
import { pageLanguages, pageUrl } from "@/lib/seo";

/** Each public page in each locale, with its alternates. */
export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PAGES.flatMap((page) =>
    LOCALES.map((locale) => ({
      url: pageUrl(page, locale),
      alternates: { languages: pageLanguages(page) },
    })),
  );
}
