import type { Locale, NotificationParamsJson } from "@app/types";
import { defineHook } from "../../common/hooks";
import type { RenderedNotification } from "./mappers";

/**
 * For words the type's copy cannot hold, such as a broadcast's. Takes a whole
 * page so the inbox makes one query. An unanswered row uses its type's copy.
 */
export type NotificationCopies = (
  rows: readonly { id: string; type: string; params: NotificationParamsJson }[],
  locale: Locale,
) => Promise<ReadonlyMap<string, RenderedNotification>>;

export const notificationCopyHook = defineHook<NotificationCopies>("notifications.copy");

export async function copiesFor(
  rows: readonly { id: string; type: string; params: NotificationParamsJson }[],
  locale: Locale,
): Promise<ReadonlyMap<string, RenderedNotification>> {
  return rows.length === 0 ? new Map() : notificationCopyHook.get()(rows, locale);
}
