"use client";

import { LIMITS } from "@app/types";
import { useTranslations } from "next-intl";

/**
 * Translated messages for form schemas. Zod's defaults are English and a field renders `error.message` as is.
 * Build the schema inside the component: the translator is a hook and the messages follow the locale.
 */
export function useValidationMessages() {
  const t = useTranslations("common.validation");
  return {
    required: t("required"),
    tooShort: (min: number) => t("tooShort", { min }),
    tooLong: (max: number) => t("tooLong", { max }),
    email: t("email"),
    code: t("code", { digits: LIMITS.signInCodeDigits }),
    invalid: t("invalid"),
  };
}
