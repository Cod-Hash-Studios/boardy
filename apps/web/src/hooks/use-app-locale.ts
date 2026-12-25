"use client";

import { DEFAULT_LOCALE, LOCALES, type Locale } from "@app/types";
import { hasLocale, useLocale } from "next-intl";

/** Narrows `useLocale()` to a `Locale` without a cast. */
export function useAppLocale(): Locale {
  const locale = useLocale();
  return hasLocale(LOCALES, locale) ? locale : DEFAULT_LOCALE;
}
