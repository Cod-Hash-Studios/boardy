import { describe, expect, it } from "bun:test";
import { LOCALES } from "@app/types";
import { appFormatter, formattingLocale } from "@/i18n/formatting-locale";

/** One formatter, so the server and the hydrating browser write the same characters. */
describe("one formatter for dates and numbers", () => {
  it("gives every language a formatting locale of that language", () => {
    for (const locale of LOCALES) expect(formattingLocale(locale).split("-")[0]).toBe(locale);
  });

  it("writes in the language's formatting locale and the time zone it is given", () => {
    const instant = new Date("2026-10-30T23:30:00.000Z");
    const day = { day: "numeric", month: "long", year: "numeric" } as const;
    expect(appFormatter({ locale: "en", timeZone: "UTC" }).dateTime(instant, day)).toBe(
      "October 30, 2026",
    );
    // Half past midnight in Paris is another day than in UTC.
    expect(appFormatter({ locale: "en", timeZone: "Europe/Paris" }).dateTime(instant, day)).toBe(
      "October 31, 2026",
    );
    expect(appFormatter({ locale: "en", timeZone: "UTC" }).number(12345.5)).toBe("12,345.5");
  });

  it("writes a relative time against the clock it is given", () => {
    const now = new Date("2026-10-30T12:00:00.000Z");
    const format = appFormatter({ locale: "en", timeZone: "UTC", now });
    expect(format.relativeTime(new Date("2026-10-30T11:55:00.000Z"))).toBe("5 minutes ago");
  });
});
