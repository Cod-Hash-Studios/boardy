import {
  DEFAULT_LOCALE,
  LIMITS,
  type Locale,
  NOTIFICATION_TYPES,
  type NotificationRegistry,
} from "@app/types";
import type { NotificationDTO, NotificationSummaryDTO } from "@app/types/modules/notifications/dto";
import { positionOf } from "../../db/keyset";
import { copiesFor } from "./copy-hook";
import { toNotificationDTO } from "./mappers";
import { listInboxRows } from "./queries";

/*
 * Separate from `./service.ts`, which the push sender cannot import, so the
 * inbox page and a push's badge count the same way.
 */

/** Bounds the reads when many rows are hidden. */
const MAX_ROUNDS = 10;

/**
 * Skips rows that cannot be rendered and reads on, so a page is never short
 * while more rows remain. `lastRead` is set when `MAX_ROUNDS` stops it early.
 */
export async function renderedRows(
  input: { userId: string; locale: Locale; unread: boolean; after: string[] | null; want: number },
  registry: NotificationRegistry,
) {
  const shown: { dto: NotificationDTO; keys: { at: string; sequence: string } }[] = [];
  let after = input.after;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const rows = await listInboxRows({
      userId: input.userId,
      unread: input.unread,
      after,
      take: input.want,
    });
    const copies = await copiesFor(rows, input.locale);
    for (const row of rows) {
      const dto = toNotificationDTO(row, input.locale, registry, copies.get(row.id));
      if (dto) shown.push({ dto, keys: row.keys });
      if (shown.length >= input.want) return { shown, lastRead: null };
    }
    const last = rows.at(-1);
    if (rows.length < input.want || !last) return { shown, lastRead: null };
    after = positionOf(last.keys);
  }
  return { shown, lastRead: after };
}

export async function inboxSummary(
  userId: string,
  registry: NotificationRegistry = NOTIFICATION_TYPES,
): Promise<NotificationSummaryDTO> {
  const { shown } = await renderedRows(
    {
      userId,
      locale: DEFAULT_LOCALE,
      unread: true,
      after: null,
      want: LIMITS.unreadCountCap + 1,
    },
    registry,
  );
  return {
    unread: Math.min(shown.length, LIMITS.unreadCountCap),
    capped: shown.length > LIMITS.unreadCountCap,
  };
}
