import { describe, expect, it } from "bun:test";
import { DEFAULT_LOCALE, type Locale } from "@app/types";
import { requestLocale } from "../../../src/common/locale";

/** No locale of the product: with one language, the fallback is told apart from a source that answers it. */
const FALLBACK = "fallback" as Locale;

const from = (headers: Record<string, string>) => requestLocale(new Headers(headers), FALLBACK);

describe("requestLocale", () => {
  it("answers the fallback when the request names no supported locale", () => {
    expect(requestLocale(undefined, FALLBACK)).toBe(FALLBACK);
    expect(requestLocale(new Headers(), "en")).toBe("en");
    expect(from({ "accept-language": "" })).toBe(FALLBACK);
    expect(from({ "accept-language": "de-DE,de;q=0.9" })).toBe(FALLBACK);
    expect(from({ "accept-language": "*" })).toBe(FALLBACK);
  });

  it("matches a supported language, ignoring the region and what comes before it", () => {
    expect(from({ "accept-language": "en-US,en;q=0.9" })).toBe("en");
    expect(from({ "accept-language": "de, en;q=0.7, it;q=0.6" })).toBe("en");
    expect(from({ "accept-language": "de, en;q=0" })).toBe(FALLBACK);
  });

  it("reads the page the request came from, then the locale cookie", () => {
    expect(
      from({ referer: "https://app.example/en/login?next=%2Fde", "accept-language": "de" }),
    ).toBe("en");
    expect(
      from({
        referer: "https://accounts.google.com/",
        cookie: "a=1; NEXT_LOCALE=en; better-auth.session_token=x.y",
        "accept-language": "de",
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
    expect(from({ referer: "https://app.example/dashboard" })).toBe(FALLBACK);
  });

  it("takes French for no locale of the product: its page, its cookie and its browser", () => {
    expect(
      from({
        referer: "https://app.example/fr/connexion",
        cookie: "NEXT_LOCALE=fr",
        "accept-language": "fr-FR,fr;q=0.9",
      }),
    ).toBe(FALLBACK);
  });

  it("reads a page of ours with no prefix as the default locale's, whatever the browser asks", () => {
    const ours = (headers: Record<string, string>) =>
      requestLocale(new Headers(headers), FALLBACK, "https://app.example");
    // The default locale's pages carry no prefix: `/login` is read in it.
    expect(ours({ referer: "https://app.example/login", "accept-language": "de" })).toBe(
      DEFAULT_LOCALE,
    );
    // Another site's page says nothing of ours.
    expect(ours({ referer: "https://app.example.evil.test/login" })).toBe(FALLBACK);
  });
});
