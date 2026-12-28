import { names } from "@app/types";

/**
 * The single list of message files. The loader, the messages' type and every check read it,
 * and `tests/i18n.test.ts` refuses a message file it does not name.
 * A domain is a next-intl namespace with one file per locale. Each module owns one, in its folder.
 * The root's checks import this file, so it must not use the `@/` alias.
 */
export const PLATFORM_DOMAINS = [
  "meta",
  "common",
  "dashboard",
  "marketing",
  "legal",
  "kit",
] as const;

export const MODULE_DOMAINS = [
  "access",
  "agents",
  "account",
  "ai",
  "archives",
  "audit",
  "auth",
  "boards",
  "broadcasts",
  "comments",
  "design",
  "hosted",
  "library",
  "notifications",
  "organizations",
  "projects",
  "proposals",
  "screens",
  "start",
  "stats",
  "storage",
  "users",
  "versions",
] as const;

/** `names()` refuses a name held by both the platform and a module. */
export const DOMAINS = names("DOMAINS", { platform: PLATFORM_DOMAINS, modules: MODULE_DOMAINS });
export type Domain = (typeof DOMAINS)[number];
export type ModuleDomain = (typeof MODULE_DOMAINS)[number];

const isModule = (domain: string): domain is ModuleDomain =>
  (MODULE_DOMAINS as readonly string[]).includes(domain);

export const isDomain = (name: string): name is Domain =>
  (DOMAINS as readonly string[]).includes(name);

/** The path from the repository's root. */
export function messageFile(domain: Domain, locale: string): string {
  return isModule(domain)
    ? `apps/web/src/modules/${domain}/messages/${locale}.json`
    : `apps/web/messages/${locale}/${domain}.json`;
}

export function messageFiles(
  locales: readonly string[],
): { domain: Domain; locale: string; path: string }[] {
  return locales.flatMap((locale) =>
    DOMAINS.map((domain) => ({ domain, locale, path: messageFile(domain, locale) })),
  );
}
