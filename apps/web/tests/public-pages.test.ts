import { describe, expect, it } from "bun:test";
import { DEFAULT_LOCALE, LOCALES, localePrefix } from "@app/types";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { publicEnv } from "@/config/env.public";
import { HOME_PAGE, PUBLIC_PAGES, type PublicPage } from "@/i18n/public-pages";
import { routing } from "@/i18n/routing";
import { pageLanguages, pageUrl } from "@/lib/seo";

const ORIGIN = publicEnv.appUrl;

describe("a public page's addresses", () => {
  it("are absolute, under the locale's localized pathname, the default locale's with no prefix", () => {
    for (const locale of LOCALES)
      expect(pageUrl(HOME_PAGE, locale)).toBe(`${ORIGIN}${localePrefix(locale)}`);
    const login: PublicPage = { pathname: "/login", meta: "meta" };
    expect(pageUrl(login, "fr")).toBe(`${ORIGIN}${localePrefix("fr")}/connexion`);
    expect(pageUrl(login, "en")).toBe(`${ORIGIN}${localePrefix("en")}/login`);
  });

  it("fill a dynamic route's segments", () => {
    const page: PublicPage = { pathname: "/invitations/[id]", params: { id: "abc" }, meta: "meta" };
    expect(pageUrl(page, "en")).toBe(`${ORIGIN}${localePrefix("en")}/invitations/abc`);
  });

  it("name every locale, and x-default as the default locale's", () => {
    expect(pageLanguages(HOME_PAGE)).toEqual({
      fr: `${ORIGIN}${localePrefix("fr")}`,
      en: `${ORIGIN}${localePrefix("en")}`,
      "x-default": ORIGIN,
    });
    const login: PublicPage = { pathname: "/login", meta: "meta" };
    expect(pageLanguages(login)["x-default"]).toBe(
      `${ORIGIN}${routing.pathnames["/login"][DEFAULT_LOCALE]}`,
    );
  });
});

describe("the sitemap", () => {
  it("lists every public page in every locale, with its alternates", () => {
    const entries = sitemap();
    expect(entries.map((entry) => entry.url).sort()).toEqual(
      PUBLIC_PAGES.flatMap((page) => LOCALES.map((locale) => pageUrl(page, locale))).sort(),
    );
    for (const entry of entries) {
      expect(Object.keys(entry.alternates?.languages ?? {}).sort()).toEqual(
        [...LOCALES, "x-default"].sort(),
      );
    }
  });
});

describe("robots.txt and the public pages", () => {
  it("names the sitemap", () => {
    expect(robots().sitemap).toBe(`${ORIGIN}/sitemap.xml`);
  });

  it("closes no public page", () => {
    const rules = robots().rules;
    const first = Array.isArray(rules) ? rules[0] : rules;
    const disallow = [first?.disallow ?? []].flat();
    for (const page of PUBLIC_PAGES) {
      for (const locale of LOCALES) {
        const path = new URL(pageUrl(page, locale)).pathname;
        expect({ path, closedBy: disallow.filter((rule) => path.startsWith(rule)) }).toEqual({
          path,
          closedBy: [],
        });
      }
    }
  });

  // The plant: a rule closes every path it prefixes, such as `/account-deletion` under `/account`.
  it("would close a public page a closed route's path begins", () => {
    const rules = robots().rules;
    const first = Array.isArray(rules) ? rules[0] : rules;
    const disallow = [first?.disallow ?? []].flat();
    expect(
      disallow.filter((rule) => `${localePrefix("en")}/account-deletion`.startsWith(rule)),
    ).toEqual([`${localePrefix("en")}/account`]);
  });
});
