import type { Locale } from "@app/types";
import { createFormatter } from "next-intl";
import { formats } from "./formats";
import { onIntlError } from "./on-error";

/**
 * The locale dates and numbers are written in. Only the formatter reads it.
 * The app's locale (URLs, messages) stays the language code, so `en` can map to `en-GB` here alone.
 */
const FORMATTING_LOCALES = {
  fr: "fr-FR",
  en: "en-US",
} as const satisfies Record<Locale, `${Locale}-${string}`>;

export function formattingLocale(locale: Locale): (typeof FORMATTING_LOCALES)[Locale] {
  return FORMATTING_LOCALES[locale];
}

/**
 * The digits of a currency's minor unit (2 for EUR, 0 for JPY, 3 for KWD).
 * It formats 1 by code, which holds no digit, and counts the digits after the first.
 */
export function currencyFractionDigits(format: Formatter, currency: string): number {
  const written = format.number(1, { style: "currency", currency, currencyDisplay: "code" });
  return Math.max(written.replace(/\D/g, "").length - 1, 0);
}

export type Formatter = ReturnType<typeof createFormatter>;

/**
 * The one formatter for dates, numbers and relative times, reached through `useFormatter()`.
 * Nothing else calls `Intl`, `toLocaleString` or next-intl's own formatters.
 */
export function appFormatter(config: {
  locale: Locale;
  /** Always set by `./request.ts`. Optional only because next-intl types it so. */
  timeZone?: string;
  now?: Date;
}): Formatter {
  return createFormatter({
    locale: formattingLocale(config.locale),
    timeZone: config.timeZone,
    now: config.now,
    formats,
    onError: onIntlError,
  });
}
