import type { Messages, NamespaceKeys, NestedKeyOf, NestedValueOf } from "next-intl";
import type { AppPathname } from "./routing";

type Namespace = NamespaceKeys<Messages, NestedKeyOf<Messages>>;

/** A messages namespace holding a page's `title` and `description`. */
export type MetaNamespace = {
  [N in Namespace]: NestedValueOf<Messages, N> extends { title: string; description: string }
    ? N
    : never;
}[Namespace];

/**
 * Listed by the sitemap and `/llms.txt`, and left open by `robots.txt`.
 * A route that no entry names stays disallowed.
 */
export interface PublicPage {
  pathname: AppPathname;
  /** A dynamic route's segment values, such as `{ slug: "pricing" }`. */
  params?: Record<string, string>;
  /** Both messages may use `{app}`. */
  meta: MetaNamespace;
}

export const HOME_PAGE: PublicPage = { pathname: "/", meta: "marketing.meta" };

export const LEGAL_PAGES = {
  legal: { pathname: "/legal", meta: "legal.notice.meta" },
  privacy: { pathname: "/privacy", meta: "legal.privacy.meta" },
  terms: { pathname: "/terms", meta: "legal.terms.meta" },
  deleteAccount: { pathname: "/delete-account", meta: "legal.deleteAccount.meta" },
  cookies: { pathname: "/cookies", meta: "legal.cookies.meta" },
} as const satisfies Record<string, PublicPage>;

export const DOWNLOAD_PAGE: PublicPage = {
  pathname: "/download",
  meta: "marketing.download.meta",
};

export const PUBLIC_PAGES: readonly PublicPage[] = [
  HOME_PAGE,
  DOWNLOAD_PAGE,
  ...Object.values(LEGAL_PAGES),
];
