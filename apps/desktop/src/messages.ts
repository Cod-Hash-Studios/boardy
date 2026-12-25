import { DEFAULT_LOCALE, LOCALES, type Locale } from "@app/types";
import en from "./messages/en.json";
import fr from "./messages/fr.json";

export type Messages = typeof en;

export const MESSAGES: Record<Locale, Messages> = { en, fr };

/** The product's language nearest to the system's (`fr-CH` is `fr`). */
export function localeOf(system: string): Locale {
  return LOCALES.find((locale) => locale === system.split("-")[0]) ?? DEFAULT_LOCALE;
}
