import type { IntlError } from "next-intl";
import { reportError } from "@/lib/observability";

/**
 * Throws outside production, so a missing message fails the test or dev server instead of rendering a fallback.
 * use-intl swallows the throw for `MISSING_FORMAT`, which `i18n/formats.ts` closes at compile time.
 */
export function onIntlError(error: IntlError): void {
  if (process.env.NODE_ENV !== "production") throw error;
  reportError("intl message or format missing", error, { where: "next-intl" });
}
