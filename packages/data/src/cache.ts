import { HOUR, MINUTE, SECOND } from "@app/utils/time";
import { defaultShouldDehydrateQuery, type Query } from "@tanstack/react-query";
import { organizationOf } from "./hooks/tenant";

/**
 * `staleTime` values. SHARED is data other people edit, PRIVATE is the user's own,
 * REF changes only on admin action or deploy, and LIVE is read again on every mount.
 */
export const TTL = {
  SHARED: 30 * SECOND,
  PRIVATE: 5 * MINUTE,
  REF: HOUR,
  LIVE: 0,
} as const;

/** Set in `meta: { persist }` to let a phone keep a query across a restart. The web persists nothing. */
export type PersistScope = "account" | "organization";

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: { persist?: PersistScope };
  }
}

export const PERSISTED_PAGES = 3;

/** An organization's query is kept only while it is active, so a switch drops the previous rows at the next write. */
export function shouldPersistQuery(query: Query, activeOrganizationId: string | null): boolean {
  if (!defaultShouldDehydrateQuery(query)) return false;
  const scope = query.meta?.persist;
  if (scope === "account") return true;
  return (
    scope === "organization" &&
    activeOrganizationId !== null &&
    organizationOf(query.queryKey) === activeOrganizationId
  );
}

export function trimForStorage(data: unknown): unknown {
  if (typeof data !== "object" || data === null || !("pages" in data) || !("pageParams" in data))
    return data;
  const { pages, pageParams } = data as { pages: unknown[]; pageParams: unknown[] };
  return {
    pages: pages.slice(0, PERSISTED_PAGES),
    pageParams: pageParams.slice(0, PERSISTED_PAGES),
  };
}
