"use client";

import type { RealtimeEvent } from "@app/types";
import { SECOND } from "@app/utils/time";
import { focusManager, type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiRequestError } from "../../api-client";
import { staleAfterChange, staleInOrganization } from "../../hooks/keys";
import { sleep } from "../../hooks/sleep";
import { streamRealtime } from "./service";

/** A stream silent for two heartbeats is dead. */
export const REALTIME_HEARTBEAT_MS = 25 * SECOND;
export const REALTIME_MAX_WAIT_MS = 30 * SECOND;
/** Doubled after each stream cut before it lived a heartbeat. */
const REALTIME_FIRST_WAIT_MS = SECOND;
export const REALTIME_GATHER_MS = 200;

export interface RealtimeLoop {
  organizationId: string;
  open: (signal: AbortSignal) => AsyncIterable<RealtimeEvent>;
  invalidate: (key: readonly unknown[]) => void;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
  now?: () => number;
  heartbeatMs?: number;
  gatherMs?: number;
  onWait?: (ms: number) => void;
}

/** Not retried: the transport's handlers decide what follows. */
const stops = (error: unknown) =>
  error instanceof ApiRequestError && (error.status === 401 || error.status === 403);

/**
 * Every `ready` invalidates the whole organization, since changes may have happened while disconnected.
 * Reconnects wait a full-jitter draw up to `min(30 s, 1 s × 2ⁿ)` after any `Retry-After`; `n` resets once a stream lives a heartbeat.
 */
export async function runRealtime(loop: RealtimeLoop, signal: AbortSignal): Promise<void> {
  const wait = loop.wait ?? sleep;
  const random = loop.random ?? Math.random;
  const now = loop.now ?? Date.now;
  const heartbeatMs = loop.heartbeatMs ?? REALTIME_HEARTBEAT_MS;
  const gatherMs = loop.gatherMs ?? REALTIME_GATHER_MS;
  const gathered = new Map<string, readonly unknown[]>();
  let gatherTimer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (gatherTimer) clearTimeout(gatherTimer);
    gatherTimer = null;
    for (const key of gathered.values()) loop.invalidate(key);
    gathered.clear();
  };
  const gather = (keys: (readonly unknown[])[]) => {
    for (const key of keys) gathered.set(JSON.stringify(key), key);
    gatherTimer ??= setTimeout(flush, gatherMs);
  };
  let n = 0;
  try {
    while (!signal.aborted) {
      const attempt = new AbortController();
      const leave = () => attempt.abort();
      signal.addEventListener("abort", leave, { once: true });
      let silence: ReturnType<typeof setTimeout> | null = null;
      const listen = () => {
        if (silence) clearTimeout(silence);
        silence = setTimeout(leave, 2 * heartbeatMs);
      };
      let readyAt: number | null = null;
      let retryAfterMs = 0;
      try {
        listen();
        for await (const event of loop.open(attempt.signal)) {
          listen();
          if (event.type === "ready") {
            readyAt = now();
            gather(staleInOrganization(loop.organizationId));
          } else if (event.type === "changed") {
            gather(
              event.changes === null
                ? staleInOrganization(loop.organizationId)
                : event.changes.flatMap((change) => staleAfterChange(change, loop.organizationId)),
            );
          }
        }
      } catch (error) {
        if (signal.aborted || stops(error)) return;
        if (error instanceof ApiRequestError && (error.status === 429 || error.status === 503))
          retryAfterMs = (error.retryAfterSeconds ?? 0) * SECOND;
      } finally {
        if (silence) clearTimeout(silence);
        signal.removeEventListener("abort", leave);
      }
      if (signal.aborted) return;
      if (readyAt !== null && now() - readyAt >= heartbeatMs) n = 0;
      const ceiling = Math.min(REALTIME_MAX_WAIT_MS, REALTIME_FIRST_WAIT_MS * 2 ** n);
      const drawn = retryAfterMs + Math.floor(random() * ceiling);
      if (ceiling < REALTIME_MAX_WAIT_MS) n++;
      loop.onWait?.(drawn);
      await wait(drawn, signal);
    }
  } finally {
    flush();
  }
}

/** A hidden tab or a backgrounded app holds no stream. */
export function whileFocused(start: () => () => void): () => void {
  let stop: (() => void) | null = null;
  const follow = () => {
    const focused = focusManager.isFocused();
    if (focused && !stop) stop = start();
    else if (!focused && stop) {
      stop();
      stop = null;
    }
  };
  follow();
  const unsubscribe = focusManager.subscribe(follow);
  return () => {
    unsubscribe();
    stop?.();
    stop = null;
  };
}

/**
 * Never cancels a read in flight, such as a next page loading.
 * That read may predate the change yet lands marked fresh, so it is invalidated again once it lands.
 */
export function invalidateKeepingReads(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
): void {
  for (const query of queryClient.getQueryCache().findAll({ queryKey }))
    if (query.state.fetchStatus === "fetching")
      void query.promise
        ?.catch(() => undefined)
        .finally(
          () =>
            void queryClient.invalidateQueries(
              { queryKey: query.queryKey, exact: true },
              { cancelRefetch: false },
            ),
        );
  void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
}

/** Mounted once by each app's signed-in layout. */
export function useRealtime(organizationId: string | null | undefined): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!organizationId) return;
    return whileFocused(() => {
      const left = new AbortController();
      void runRealtime(
        {
          organizationId,
          open: (signal) => streamRealtime({ signal, organization: organizationId }),
          invalidate: (queryKey) => invalidateKeepingReads(queryClient, queryKey),
        },
        left.signal,
      );
      return () => left.abort();
    });
  }, [organizationId, queryClient]);
}
