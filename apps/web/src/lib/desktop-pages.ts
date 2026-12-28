import type { UrlParam } from "@app/data/params";
import { firstParam } from "@app/data/params";
import type { Locale } from "@app/types";
import { localizedPath, routeOfAddress } from "@/i18n/paths";

/**
 * Whether a path leads to a page the desktop app is handed: a board and its pages, a project. For
 * the sign-in, where a person signed out who opens one of them lands.
 */
export function opensInDesktopApp(path: string): boolean {
  const route = routeOfAddress(path.split(/[?#]/)[0] ?? "");
  return (
    route !== null &&
    (route.pathname === "/projects/[projectId]" || route.pathname.startsWith("/boards/[boardId]"))
  );
}

/** The page an address that opens the app stands for (`/open/…`), with what it says of it. */
export function openedPath(
  locale: Locale,
  page: "/boards/[boardId]" | "/boards/[boardId]/play",
  boardId: string,
  search: Record<string, UrlParam>,
): string {
  const query = new URLSearchParams();
  for (const name of Object.keys(search)) {
    const value = firstParam(search[name]);
    if (value) query.set(name, value);
  }
  const path = localizedPath(locale, page, { boardId });
  return query.size > 0 ? `${path}?${query}` : path;
}
