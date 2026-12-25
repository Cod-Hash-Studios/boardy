import { LOCALES, type Locale } from "@app/types";
import { requestLocale } from "../../common/locale";
import { env } from "../../config/env";

/** The user's stored locale, else the request's, else `DEFAULT_EMAIL_LOCALE`. */
export function localeFor(user: unknown, headers?: Headers): Locale {
  const stored = (user as { locale?: unknown } | undefined)?.locale;
  if (typeof stored === "string" && (LOCALES as readonly string[]).includes(stored)) {
    return stored as Locale;
  }
  // The web is served from the auth origin (decision 0014): a page of it with no prefix is the default's.
  return requestLocale(headers, env.DEFAULT_EMAIL_LOCALE, env.BETTER_AUTH_URL);
}
