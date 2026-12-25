"use client";

import { useNow, useTimeZone } from "next-intl";
import { useMemo } from "react";
import { useAppLocale } from "@/hooks/use-app-locale";
import { appFormatter, type Formatter } from "@/i18n/formatting-locale";

/** Replaces next-intl's `useFormatter`. */
export function useFormatter(): Formatter {
  const locale = useAppLocale();
  const timeZone = useTimeZone();
  const now = useNow();
  return useMemo(() => appFormatter({ locale, timeZone, now }), [locale, timeZone, now]);
}
