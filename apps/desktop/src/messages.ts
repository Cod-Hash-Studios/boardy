import { DEFAULT_LOCALE, LOCALES, type Locale } from "@app/types";
import en from "./messages/en.json";

export type Messages = typeof en;

export const MESSAGES: Record<Locale, Messages> = { en };

/** The product's language nearest to the system's (`en-GB` is `en`). */
export function localeOf(system: string): Locale {
  return LOCALES.find((locale) => locale === system.split("-")[0]) ?? DEFAULT_LOCALE;
}
