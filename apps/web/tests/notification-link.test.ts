import { describe, expect, it } from "bun:test";
import { hrefOfLink } from "@/lib/notification-link";

describe("hrefOfLink()", () => {
  it("names the route a product path matches, its parameters read from its segments", () => {
    expect(hrefOfLink("/invitations/abc")).toEqual({
      pathname: "/invitations/[id]",
      params: { id: "abc" },
    });
    expect(hrefOfLink("/account")).toEqual({ pathname: "/account" });
    expect(hrefOfLink("/organization?tab=members#top")).toEqual({
      pathname: "/organization",
      query: { tab: "members" },
    });
  });

  it("leads nowhere for a link off the product, with a locale, or no route matches", () => {
    for (const link of [
      "//evil.example",
      "https://evil.example",
      "/fr/account",
      "/nowhere/at/all",
      "/invitations/%ff",
    ])
      expect({ link, href: hrefOfLink(link) }).toEqual({ link, href: null });
  });
});
