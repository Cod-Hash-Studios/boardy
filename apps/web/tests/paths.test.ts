import { describe, expect, it } from "bun:test";
import { DEFAULT_LOCALE, LOCALES, localePrefix } from "@app/types";
import { localizedPath, PATHNAMES } from "@/i18n/paths";
import { routing } from "@/i18n/routing";

describe("localizedPath", () => {
  it("prefixes every locale but the default, and takes the page's own path where it has one", () => {
    expect(localizedPath("en", "/login")).toBe(`${localePrefix("en")}/login`);
    expect(localizedPath("en", "/onboarding")).toBe(`${localePrefix("en")}/welcome`);
    // The default locale's home is the bare `/`.
    expect(localizedPath(DEFAULT_LOCALE, "/")).toBe("/");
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
