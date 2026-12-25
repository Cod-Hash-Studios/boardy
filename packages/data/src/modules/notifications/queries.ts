import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { notificationsKeys } from "./keys";
import { getNotificationPreferences, getNotificationSummary, listNotifications } from "./service";

/** No `"use client"`: a Server Component imports this. */
export const NOTIFICATIONS_PAGE_SIZE = 20;

export function notificationsListQuery(
  input: { unread?: boolean } = {},
  options: ApiRequestOptions = {},
) {
  const filters = { limit: NOTIFICATIONS_PAGE_SIZE, ...(input.unread ? { unread: true } : {}) };
  return infiniteQueryOptions({
    queryKey: notificationsKeys.list(filters),
    queryFn: ({ pageParam, signal }) =>
      listNotifications({ ...filters, cursor: pageParam }, { ...options, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: TTL.PRIVATE,
  });
}

export function notificationSummaryQuery(options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: notificationsKeys.summary(),
    queryFn: ({ signal }) => getNotificationSummary({ ...options, signal }),
    staleTime: TTL.PRIVATE,
  });
}

export function notificationPreferencesQuery(options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: notificationsKeys.preferences(),
    queryFn: ({ signal }) => getNotificationPreferences({ ...options, signal }),
    staleTime: TTL.PRIVATE,
  });
}
