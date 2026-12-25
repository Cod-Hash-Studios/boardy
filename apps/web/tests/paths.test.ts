import { describe, expect, it } from "bun:test";
import { DEFAULT_LOCALE, LOCALES, localePrefix } from "@app/types";
import { localizedPath, PATHNAMES } from "@/i18n/paths";
import { routing } from "@/i18n/routing";

describe("localizedPath", () => {
  it("prefixes every locale but the default, and takes the locale's own path where it has one", () => {
    expect(localizedPath("fr", "/login")).toBe(`${localePrefix("fr")}/connexion`);
    expect(localizedPath("en", "/login")).toBe(`${localePrefix("en")}/login`);
    expect(localizedPath("fr", "/dashboard")).toBe(`${localePrefix("fr")}/dashboard`);
    // The default locale's home is the bare `/`.
    expect(localizedPath(DEFAULT_LOCALE, "/")).toBe("/");
    for (const locale of LOCALES)
      if (locale !== DEFAULT_LOCALE) expect(localizedPath(locale, "/")).toBe(`/${locale}`);
  });

  it("fills a dynamic segment, and refuses one left empty", () => {
    expect(localizedPath("en", "/invitations/[id]", { id: "a b" })).toBe(
      `${localePrefix("en")}/invitations/a%20b`,
    );
    expect(() => localizedPath("en", "/invitations/[id]")).toThrow("needs its [id]");
  });

  it("answers for every pathname in every locale", () => {
    expect(PATHNAMES.length).toBe(Object.keys(routing.pathnames).length);
    for (const locale of LOCALES)
      for (const pathname of PATHNAMES) {
        const params = Object.fromEntries(
          [...pathname.matchAll(/\[([^\]]+)\]/g)].map(([, name]) => [name as string, "x"]),
        );
        expect(localizedPath(locale, pathname, params)).toStartWith(localePrefix(locale) || "/");
      }
  });
});
