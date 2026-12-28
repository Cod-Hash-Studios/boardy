import { DEFAULT_LOCALE, LOCALES, type Locale } from "@app/types";

/**
 * A request's locale, for an email sent before the person has a stored
 * preference. In order:
 *
 * 1. the `Referer` page's locale, what the person is reading: its prefix,
 *    or, on a page of `ownOrigin` with none, the default locale, whose
 *    pages carry no prefix (`localePrefix: "as-needed"`, the web's routing);
 * 2. the `NEXT_LOCALE` cookie, for a request with no such `Referer`, such
 *    as the return from Google;
 * 3. `Accept-Language`;
 *
 * then `fallback`.
 */
export function requestLocale(
  headers: Headers | undefined,
  fallback: Locale,
  ownOrigin?: string,
): Locale {
  return (
    pageLocale(headers?.get("referer"), ownOrigin) ??
    cookieLocale(headers?.get("cookie")) ??
    acceptedLocale(headers?.get("accept-language")) ??
    fallback
  );
}

function supported(value: string | undefined): Locale | null {
  return LOCALES.find((locale) => locale === value) ?? null;
}

/** A page under a locale's prefix is that locale's; our own `https://app.example/login`, the default's. */
function pageLocale(referer: string | null | undefined, ownOrigin?: string): Locale | null {
  if (!referer) return null;
  try {
    const page = new URL(referer);
    const prefix = supported(page.pathname.split("/")[1]);
    if (prefix) return prefix;
    return ownOrigin && page.origin === new URL(ownOrigin).origin ? DEFAULT_LOCALE : null;
  } catch {
    return null;
  }
}

/** next-intl's default cookie name, which the web's routing keeps. */
const LOCALE_COOKIE = "NEXT_LOCALE";

function cookieLocale(cookie: string | null | undefined): Locale | null {
  if (!cookie) return null;
  for (const pair of cookie.split(";")) {
    const [name, value] = pair.trim().split("=");
    if (name === LOCALE_COOKIE) return supported(value);
  }
  return null;
}

/** The best supported locale an `Accept-Language` header asks for, by quality. */
function acceptedLocale(acceptLanguage: string | null | undefined): Locale | null {
  if (!acceptLanguage) return null;

  const candidates = acceptLanguage
    .split(",")
    .map((part, index) => {
      // The default only satisfies the compiler: `split` always yields one element.
      const [tag = "", ...params] = part.trim().split(";");
      const q = params
        .map((p) => p.trim())
        .find((p) => p.startsWith("q="))
        ?.slice(2);
      const quality = q === undefined ? 1 : Number.parseFloat(q);
      return { tag: tag.toLowerCase(), quality: Number.isNaN(quality) ? 0 : quality, index };
    })
    .filter((c) => c.tag && c.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);

  for (const { tag } of candidates) {
    const match = supported(tag.split("-")[0]);
    if (match) return match;
  }
  return null;
}
