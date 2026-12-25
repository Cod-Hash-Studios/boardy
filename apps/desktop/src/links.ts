import { DESKTOP_AUTHORIZE_PAGE } from "@app/types/modules/auth/desktop";
import { DESKTOP_SCHEME, readDesktopOpen } from "@app/types/modules/auth/desktop-links";
import { SIGN_IN_PATHS } from "./addresses";
import { pathOn } from "./state";

/** The link of the app's scheme among what a start was given, as Windows and Linux hand it. */
export const linkIn = (argv: readonly string[]): string | undefined =>
  argv.find((argument) => argument.startsWith(`${DESKTOP_SCHEME}://`));

/**
 * The page a link opens, on the product's origin; `null` for what is no page of a tab: the sign-in,
 * which is the shell's here, and the API, which any program could then have the session call.
 */
export function pageOfLink(address: string, origin: string): string | null {
  const asked = readDesktopOpen(address);
  const path = asked === null ? null : pathOn(asked, origin);
  if (path === null) return null;
  const { pathname } = new URL(path, origin);
  const page = pathname.replace(/\/+$/, "");
  if (SIGN_IN_PATHS.has(page) || page === DESKTOP_AUTHORIZE_PAGE) return null;
  return page === "/api" || page.startsWith("/api/") ? null : path;
}
