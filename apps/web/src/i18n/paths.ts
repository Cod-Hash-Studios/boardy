import { DEFAULT_LOCALE, LOCALES, type Locale, localePrefix } from "@app/types";
import { type AppPathname, routing } from "./routing";

export const PATHNAMES = Object.keys(routing.pathnames) as AppPathname[];

/**
 * For code outside Next.js, such as end-to-end helpers and the seed. Inside the app, use `getPathname()`.
 *
 *   localizedPath("fr", "/invitations/[id]", { id }) // "/fr/invitations/<id>"
 *   localizedPath("en", "/invitations/[id]", { id }) // "/invitations/<id>", the default's
 */
export function localizedPath(
  locale: Locale,
  pathname: AppPathname,
  params: Record<string, string> = {},
): string {
  const entry = routing.pathnames[pathname];
  const localized = typeof entry === "string" ? entry : entry[locale];
  const filled = localized.replace(/\[([^\]]+)\]/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`${pathname} needs its [${name}]`);
    return encodeURIComponent(value);
  });
  // The home of the default locale is the bare `/`, every other page its path after its prefix.
  return filled === "/" ? localePrefix(locale) || "/" : `${localePrefix(locale)}${filled}`;
}

export interface MatchedRoute {
  pathname: AppPathname;
  params: Record<string, string>;
}

/** The route `path` is an address of, a `[param]` taking one segment, as `written` spells each. */
function routeMatching(
  path: string,
  written: (pathname: AppPathname) => string,
): MatchedRoute | null {
  const segments = path.split("/").filter(Boolean);
  for (const pathname of PATHNAMES) {
    const pattern = written(pathname).split("/").filter(Boolean);
    if (pattern.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const matches = pattern.every((part, index) => {
      const segment = segments[index] ?? "";
      const name = /^\[(\w+)\]$/.exec(part)?.[1];
      if (!name) return part === segment;
      try {
        params[name] = decodeURIComponent(segment);
        return true;
      } catch {
        // A malformed escape matches no route parameter.
        return false;
      }
    });
    if (matches) return { pathname, params };
  }
  return null;
}

/** For a path that names no locale, as the API writes its links. */
export const routeOfProductPath = (path: string) => routeMatching(path, (pathname) => pathname);

/** The inverse of `localizedPath()`: for an address as a browser asks for it. */
export function routeOfAddress(path: string): MatchedRoute | null {
  const named = LOCALES.find((one) => path === `/${one}` || path.startsWith(`/${one}/`));
  return routeMatching(named ? path.slice(named.length + 1) : path, (pathname) => {
    const entry = routing.pathnames[pathname];
    return typeof entry === "string" ? entry : entry[named ?? DEFAULT_LOCALE];
  });
}
