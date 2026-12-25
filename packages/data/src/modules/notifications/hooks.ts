"use client";

import type { NotificationChannel } from "@app/types/modules/notifications/enums";
import { usePagedRead, useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { notificationsKeys } from "./keys";
import {
  notificationPreferencesQuery,
  notificationSummaryQuery,
  notificationsListQuery,
} from "./queries";
import {
  markNotificationOpened,
  markNotificationsRead,
  unsubscribeFromNotificationEmail,
  updateNotificationPreferences,
} from "./service";

/** Read again on every focus, since notifications arrive without any action here. */
export function useNotifications(input: { unread?: boolean } = {}) {
  return usePagedRead({ ...notificationsListQuery(input), refetchOnWindowFocus: "always" });
}

export function useNotificationSummary() {
  return useRead({ ...notificationSummaryQuery(), refetchOnWindowFocus: "always" });
}

export function useNotificationPreferences() {
  return useRead(notificationPreferencesQuery());
}

export function useMarkNotificationsRead() {
  return useModuleWrite({
    mutationFn: (which: { ids: string[] } | { all: true }) => markNotificationsRead(which),
    stale: () => [notificationsKeys.all],
  });
}

export function useOpenNotification() {
  return useModuleWrite({
    mutationFn: ({ id, channel }: { id: string; channel: NotificationChannel }) =>
      markNotificationOpened(id, channel),
    stale: () => [notificationsKeys.all],
  });
}

export function useUpdateNotificationPreferences() {
  return useModuleWrite({
    mutationFn: ({
      revision,
      ...change
    }: Parameters<typeof updateNotificationPreferences>[0] & { revision: number }) =>
      updateNotificationPreferences(change, { revision }),
    stale: () => [notificationsKeys.preferences()],
  });
}

export function useUnsubscribeFromEmail() {
  return useModuleWrite({
    mutationFn: (token: string) => unsubscribeFromNotificationEmail(token),
    stale: () => [notificationsKeys.preferences()],
  });
}
