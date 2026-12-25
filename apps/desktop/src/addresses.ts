import { type Locale, localePrefix } from "@app/types";

/** Where the product runs: what a packaged app shows, and where it finds its next version. */
export const PRODUCT = "https://board.codhash.com";

/** The web app's pages the shell knows by name, held to its routing by `tests/desktop-paths.test.ts`. */

export const homeOf = (locale: Locale) => `${localePrefix(locale)}/dashboard`;

export const SIGN_IN_PATHS: ReadonlySet<string> = new Set(["/login", "/fr/connexion"]);
