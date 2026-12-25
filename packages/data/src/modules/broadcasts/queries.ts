import type { Locale } from "@app/types";
import type { BroadcastTarget } from "@app/types/modules/broadcasts/dto";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { broadcastsKeys } from "./keys";
import {
  getBroadcast,
  listBroadcastSegments,
  listBroadcasts,
  previewBroadcast,
  readBroadcastAudience,
} from "./service";

/** No organization in the keys: broadcasts belong to the platform. */
export const BROADCASTS_PAGE_SIZE = 20;

export function broadcastsListQuery(options: ApiRequestOptions = {}) {
  const input = { limit: BROADCASTS_PAGE_SIZE };
  return infiniteQueryOptions({
    queryKey: broadcastsKeys.list(input),
    queryFn: ({ pageParam, signal }) =>
      listBroadcasts({ ...input, cursor: pageParam }, { ...options, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Another admin may schedule, and the fan-out sends.
    staleTime: TTL.SHARED,
  });
}

export function broadcastDetailQuery(id: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: broadcastsKeys.detail(id),
    queryFn: ({ signal }) => getBroadcast(id, { ...options, signal }),
    staleTime: TTL.SHARED,
  });
}

export function broadcastPreviewQuery(id: string, locale: Locale, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: broadcastsKeys.preview(id, locale),
    queryFn: ({ signal }) => previewBroadcast(id, locale, { ...options, signal }),
    staleTime: TTL.SHARED,
  });
}

type AudienceTarget = BroadcastTarget;

export function broadcastAudienceQuery(target: AudienceTarget, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: broadcastsKeys.audience(target),
    queryFn: ({ signal }) => readBroadcastAudience(target, { ...options, signal }),
    // The count is read again before a send anyway.
    staleTime: TTL.SHARED,
  });
}

export function broadcastSegmentsQuery(options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: broadcastsKeys.segments(),
    queryFn: ({ signal }) => listBroadcastSegments({ ...options, signal }),
    // Segments change only with a deployment.
    staleTime: TTL.REF,
  });
}
