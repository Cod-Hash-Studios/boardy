import { AUTH_APP_LINKS } from "./modules/auth/links.ts";
import type { Locale } from "./platform";
import { registry } from "./registry.ts";

/**
 * The web pages the native app opens from a link, with their localized forms. A page with no
 * native screen is never claimed.
 *
 * `app.config.ts` loads this file on plain Node, so its imports keep their extension and the rest
 * are types only.
 */
export const APP_LINK_PATHS = registry("APP_LINK_PATHS", {
  auth: AUTH_APP_LINKS,
}) satisfies Record<string, string | Record<Locale, string>>;

export type AppLinkPath = keyof typeof APP_LINK_PATHS;

/** Without the locale's prefix. */
// @public: read by the template's native app, which Boardy removed.
export function localizedAppLinkPath(path: AppLinkPath, locale: Locale): string {
  const entry: string | Record<Locale, string> = APP_LINK_PATHS[path];
  return typeof entry === "string" ? entry : entry[locale];
}
