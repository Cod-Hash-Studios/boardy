import { isProductPath } from "@app/types";
import { type MatchedRoute, routeOfProductPath } from "@/i18n/paths";
import { routing } from "@/i18n/routing";

/** Where a notification's link leads, as `@/i18n/navigation` takes it. */
export type NotificationHref = Pick<MatchedRoute, "pathname"> & {
  params?: Record<string, string>;
  query?: Record<string, string>;
};

/**
 * Matches a locale-free product path against the route pathnames. The query is kept, as what the page
 * opens on (SHR-14's `?share=`); the fragment is dropped. With no match it returns `null` and the row
 * is only marked read.
 */
export function hrefOfLink(link: string): NotificationHref | null {
  if (!isProductPath(link, routing.locales)) return null;
  const path = link.split(/[?#]/, 1)[0] ?? "";
  const search = link.slice(path.length).split("#", 1)[0] ?? "";
  const query = Object.fromEntries(new URLSearchParams(search.replace(/^\?/, "")));
  const route = routeOfProductPath(path);
  return (
    route && {
      pathname: route.pathname,
      ...(Object.keys(route.params).length > 0 ? { params: route.params } : {}),
      ...(Object.keys(query).length > 0 ? { query } : {}),
    }
  );
}
