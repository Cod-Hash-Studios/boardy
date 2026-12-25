import { describe, expect, it } from "bun:test";
import { DEFAULT_LOCALE } from "@app/types";
import { requestLocale } from "../../../src/common/locale";

const from = (headers: Record<string, string>) => requestLocale(new Headers(headers), "fr");

describe("requestLocale", () => {
  it("answers the fallback when the request names no supported locale", () => {
    expect(requestLocale(undefined, "fr")).toBe("fr");
    expect(requestLocale(new Headers(), "en")).toBe("en");
    expect(from({ "accept-language": "" })).toBe("fr");
    expect(from({ "accept-language": "de-DE,de;q=0.9" })).toBe("fr");
    expect(from({ "accept-language": "*" })).toBe("fr");
  });

  it("matches a supported language, ignoring the region", () => {
    expect(from({ "accept-language": "en-US,en;q=0.9" })).toBe("en");
    expect(requestLocale(new Headers({ "accept-language": "fr-CH" }), "en")).toBe("fr");
  });

  it("honours quality ordering", () => {
    expect(from({ "accept-language": "en;q=0.5, fr;q=0.8" })).toBe("fr");
    expect(from({ "accept-language": "de, en;q=0.7, fr;q=0.6" })).toBe("en");
  });

  it("prefers the locale of the page the request came from", () => {
    expect(
      from({ referer: "https://app.example/en/login?next=%2Ffr", "accept-language": "fr" }),
    ).toBe("en");
    expect(from({ referer: "https://app.example/en", cookie: "NEXT_LOCALE=fr" })).toBe("en");
  });

  it("reads the locale cookie when the page names no locale", () => {
    expect(
      from({
        referer: "https://accounts.google.com/",
        cookie: "a=1; NEXT_LOCALE=en; better-auth.session_token=x.y",
        "accept-language": "fr",
      }),
    ).toBe("en");
  });

  it("ignores what names no supported locale, and goes on to the next source", () => {
    expect(
      from({
        referer: "not a url",
        cookie: "NEXT_LOCALE=de",
        "accept-language": "en",
      }),
    ).toBe("en");
    expect(from({ referer: "https://app.example/dashboard" })).toBe("fr");
  });

  it("reads a page of ours with no prefix as the default locale's, whatever the browser asks", () => {
    const ours = (headers: Record<string, string>) =>
      requestLocale(new Headers(headers), "fr", "https://app.example");
    // The default locale's pages carry no prefix: `/login` is read in it.
    expect(ours({ referer: "https://app.example/login", "accept-language": "fr" })).toBe(
      DEFAULT_LOCALE,
    );
    expect(ours({ referer: "https://app.example/", cookie: "NEXT_LOCALE=fr" })).toBe(
      DEFAULT_LOCALE,
    );
    // A prefix still wins, and another site's page says nothing of ours.
    expect(ours({ referer: "https://app.example/fr/connexion" })).toBe("fr");
    expect(ours({ referer: "https://accounts.google.com/signin", cookie: "NEXT_LOCALE=en" })).toBe(
      "en",
    );
    expect(ours({ referer: "https://app.example.evil.test/login" })).toBe("fr");
  });
});
