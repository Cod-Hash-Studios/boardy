/** UI locales. The web router, the API emails and Accept-Language parsing all derive from this. */
export const LOCALES = ["fr", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/**
 * What stands before a locale's pages in the web's addresses: nothing for the default locale's
 * (`/login`), the locale for the others (`/fr/connexion`). The web's routing
 * (`localePrefix: "as-needed"`) and whatever writes a page's address outside it, an email's link
 * among them, read it here.
 */
export function localePrefix(locale: Locale): string {
  return locale === DEFAULT_LOCALE ? "" : `/${locale}`;
}

/** React Native's `Platform.OS`, each with its own minimum version. */
export const APP_PLATFORMS = ["ios", "android"] as const;
export type AppPlatform = (typeof APP_PLATFORMS)[number];
