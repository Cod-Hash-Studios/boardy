import { routeOfAddress } from "@/i18n/paths";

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
