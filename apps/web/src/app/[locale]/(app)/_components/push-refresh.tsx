"use client";

import { notificationsKeys } from "@app/data/modules/notifications/keys";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { refreshPush, rememberPushKeys, type WebPushKeys } from "@/lib/push/push";

/**
 * Registers this browser's push again on each page load, without asking.
 * It keeps the keys for sign-out and refetches the inbox when the worker says a push arrived.
 */
export function PushRefresh({ keys, userId }: { keys: WebPushKeys; userId: string }) {
  const queryClient = useQueryClient();
  useEffect(() => {
    rememberPushKeys(keys);
    void refreshPush(keys, userId);
    const container = "serviceWorker" in navigator ? navigator.serviceWorker : null;
    if (!container) return;
    const onMessage = (event: MessageEvent) => {
      if ((event.data as { type?: unknown } | null)?.type === "push-received")
        void queryClient.invalidateQueries({ queryKey: notificationsKeys.all });
    };
    container.addEventListener("message", onMessage);
    return () => container.removeEventListener("message", onMessage);
  }, [keys, userId, queryClient]);
  return null;
}
