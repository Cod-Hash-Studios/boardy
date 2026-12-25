import type { NotificationDeliveryStatus } from "@app/types/modules/notifications/enums";
import { eq, inArray, sql } from "drizzle-orm";
import { type Age, olderThan } from "../../../db/age";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../../db/batch";
import { oneOrNull } from "../../../db/returning";
import { type Executor, executor, unscoped } from "../../../db/tenant";
import { notificationDeliveries, notificationEmailEvents, notifications } from "../schema";

/** `false` when already recorded, so a resent callback changes nothing. */
export async function recordEmailEvent(
  id: string,
  type: string,
  tx: Executor = executor(),
): Promise<boolean> {
  const rows = await tx
    .insert(notificationEmailEvents)
    .values({ id, type })
    .onConflictDoNothing()
    .returning({ id: notificationEmailEvents.id });
  return rows.length > 0;
}

/** `null` when no delivery holds the id yet, or its status is not in `from`. */
export async function moveEmailDelivery(
  providerRef: string,
  from: readonly NotificationDeliveryStatus[],
  to: { status: NotificationDeliveryStatus; reason: string | null; delivered?: boolean },
  tx: Executor = executor(),
): Promise<{ userId: string } | null> {
  return oneOrNull(
    tx
      .update(notificationDeliveries)
      .set({
        status: to.status,
        reason: to.reason,
        ...(to.delivered ? { deliveredAt: sql`now()` } : {}),
      })
      .from(notifications)
      .where(
        unscoped(
          notifications,
          eq(notifications.id, notificationDeliveries.notificationId),
          eq(notificationDeliveries.channel, "email"),
          eq(notificationDeliveries.providerRef, providerRef),
          inArray(notificationDeliveries.status, [...from]),
        ),
      )
      .returning({ userId: notifications.userId }),
  );
}

export function deleteEmailEventsOlderThan(age: Age, options: BatchOptions = {}): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteEmailEventsOlderThan",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(notificationEmailEvents)
        .where(
          unscoped(
            notificationEmailEvents,
            inArray(
              notificationEmailEvents.id,
              tx
                .select({ id: notificationEmailEvents.id })
                .from(notificationEmailEvents)
                .where(olderThan(notificationEmailEvents.receivedAt, age))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ id: notificationEmailEvents.id }),
  }).then(rowsRead);
}
