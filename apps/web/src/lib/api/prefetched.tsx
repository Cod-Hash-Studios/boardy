"use client";

import {
  type DehydratedState,
  hydrate,
  type InfiniteData,
  type Query,
  useQueryClient,
} from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo } from "react";

type DehydratedQuery = DehydratedState["queries"][number];

/**
 * Puts a page's server prefetch into the browser's cache, in place of TanStack's `HydrationBoundary`.
 * A query the cache lacks is filled during the render, so the first paint has its rows.
 * A held query takes a newer server copy after commit, unless the browser has moved past it.
 * Every `router.refresh()` sends a new server render to a page already shown, so this matters.
 */
export function Prefetched({
  state,
  children,
}: {
  state: DehydratedState | undefined;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();

  const held = useMemo(() => {
    const cache = queryClient.getQueryCache();
    const sent = state?.queries ?? [];
    const fresh = sent.filter((query) => !cache.get(query.queryHash));
    if (fresh.length > 0) hydrate(queryClient, { queries: fresh });
    return sent.filter((query) => !fresh.includes(query));
  }, [queryClient, state]);

  useEffect(() => {
    const cache = queryClient.getQueryCache();
    // Read after commit, not at render: the browser may have started a fetch in between.
    const queries = held.filter((query) => !movedPast(cache.get(query.queryHash), query));
    if (queries.length > 0) hydrate(queryClient, { queries });
  }, [queryClient, held]);

  return children;
}

/**
 * The browser keeps its copy in two cases. A "Show more" fetch is running, and the server's state would
 * erase its loading state. Or a paged query holds more pages than the server's first page.
 */
function movedPast(cached: Query | undefined, sent: DehydratedQuery): boolean {
  if (!cached) return false;
  // `fetchMeta` outlives its fetch, so the fetch status is checked too.
  if (cached.state.fetchStatus === "fetching" && cached.state.fetchMeta?.fetchMore) return true;
  if (cached.queryType !== "infinite") return false;
  return pagesOf(cached.state.data) > pagesOf(sent.state.data);
}

function pagesOf(data: unknown): number {
  return (data as InfiniteData<unknown> | undefined)?.pages.length ?? 0;
}
