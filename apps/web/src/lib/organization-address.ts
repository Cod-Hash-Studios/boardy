import { isUuid, ORGANIZATION_PARAM } from "@app/types";
import type { AppPathname } from "@/i18n/routing";

/** The signed-in pages about no project and no board, each with every page under it. */
export const ORGANIZATION_PAGES = [
  "/dashboard",
  "/recents",
  "/library",
  "/notifications",
  "/settings",
  "/admin",
  "/account",
  "/organization",
] as const satisfies readonly AppPathname[];

export const carriesOrganization = (pathname: string): boolean =>
  ORGANIZATION_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`));

/** `pathname` is the route's template: a project's or a board's organization is its own, whatever is added. */
export function organizationNamed(pathname: string, search: URLSearchParams): string | null {
  const named = carriesOrganization(pathname) ? search.get(ORGANIZATION_PARAM) : null;
  return named && isUuid(named) ? named.toLowerCase() : null;
}
