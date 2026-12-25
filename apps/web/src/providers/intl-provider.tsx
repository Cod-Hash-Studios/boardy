"use client";

import { NextIntlClientProvider } from "next-intl";
import { useAppLocale } from "@/hooks/use-app-locale";
import { onIntlError } from "@/i18n/on-error";

/**
 * Gives client components the server's `onError`, a function that cannot cross the RSC boundary.
 * It nests inside the server provider and inherits every option except `locale`, so it passes that again.
 */
export function IntlErrorProvider({ children }: { children: React.ReactNode }) {
  const locale = useAppLocale();
  return (
    <NextIntlClientProvider locale={locale} onError={onIntlError}>
      {children}
    </NextIntlClientProvider>
  );
}
