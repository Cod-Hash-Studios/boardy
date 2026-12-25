"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { errorKeyOf, errorSentenceOf } from "@/lib/error-key";

/**
 * The calling module's own `errors` word an API error first, such as `invoices.errors.FORBIDDEN`.
 * Otherwise the code's owner words it (`errorSentenceOf`).
 */
export type ErrorsNamespace = Extract<Parameters<typeof useTranslations>[0], `${string}errors`>;

export function useErrorMessage(namespace?: ErrorsNamespace) {
  const own = useTranslations(namespace ?? "common.errors");
  const every = useTranslations();
  // Stable across renders, so a screen may depend on it in an effect.
  return useCallback(
    (error: unknown): string => {
      const key = errorKeyOf(error);
      return own.has(key) ? own(key) : every(errorSentenceOf(key));
    },
    [own, every],
  );
}
