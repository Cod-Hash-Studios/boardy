import type {
  DevicePlatform,
  NotificationChannel,
  NotificationDeliveryStatus,
} from "@app/types/modules/notifications/enums";
import { count, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { type Age, hasPassed, olderThan } from "../../../db/age";
import { type Executor, executor, unscoped } from "../../../db/tenant";
import { devices, notificationDeliveries, notifications } from "../schema";
import { REASON_CANCELLED as CANCELLED } from "./deliveries";

/* What `broadcasts` may do to this module's tables, through its index. */

/**
 * A row leased right now is mid-send, so it is only marked `cancelled`. The
 * settle, the release and the pre-send re-read all honour the mark, even
 * after a drain dies. The count excludes marked rows.
 */
export async function skipWaitingDeliveries(
  broadcastId: string,
  tx: Executor = executor(),
): Promise<number> {
  const ofBroadcast = inArray(
    notificationDeliveries.notificationId,
    tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(unscoped(notifications, eq(notifications.broadcastId, broadcastId))),
  );
  const skipped = await tx
    .update(notificationDeliveries)
    .set({ status: "skipped", reason: CANCELLED, leaseUntil: null })
    .where(
      unscoped(
        notificationDeliveries,
        eq(notificationDeliveries.status, "pending"),
        or(isNull(notificationDeliveries.leaseUntil), hasPassed(notificationDeliveries.leaseUntil)),
        ofBroadcast,
      ),
    )
    .returning({ id: notificationDeliveries.id });
  // Whatever is still pending is leased, so it is mid-send.
  await tx
    .update(notificationDeliveries)
    .set({ reason: CANCELLED })
    .where(
      unscoped(notificationDeliveries, eq(notificationDeliveries.status, "pending"), ofBroadcast),
    );
  return skipped.length;
}

export interface DeliveryTally {
  channel: NotificationChannel;
  /** `null` for in-app and email. */
  platform: DevicePlatform | null;
  status: NotificationDeliveryStatus;
  reason: string | null;
  count: number;
}

export async function tallyBroadcast(
  broadcastId: string,
  tx: Executor = executor(),
): Promise<{ recipients: number; tally: DeliveryTally[] }> {
  const [recipients, tally] = await Promise.all([
    tx
      .select({ count: count() })
      .from(notifications)
      .where(unscoped(notifications, eq(notifications.broadcastId, broadcastId))),
    tx
      .select({
        channel: notificationDeliveries.channel,
        platform: notificationDeliveries.platform,
        status: notificationDeliveries.status,
        reason: notificationDeliveries.reason,
        count: count(),
      })
      .from(notificationDeliveries)
      .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
      .where(unscoped(notifications, eq(notifications.broadcastId, broadcastId)))
      .groupBy(
        notificationDeliveries.channel,
        notificationDeliveries.platform,
        notificationDeliveries.status,
        notificationDeliveries.reason,
      ),
  ]);
  return { recipients: recipients[0]?.count ?? 0, tally };
}

/** Their counts must be frozen before the purge deletes these rows. */
export async function broadcastsWithRowsOlderThan(
  age: Age,
  tx: Executor = executor(),
): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ broadcastId: notifications.broadcastId })
    .from(notifications)
    .where(
      unscoped(
        notifications,
        isNotNull(notifications.broadcastId),
        olderThan(notifications.createdAt, age),
      ),
    );
  return rows.flatMap((row) => (row.broadcastId ? [row.broadcastId] : []));
}

export async function deliveriesOf(notificationId: string, tx: Executor = executor()) {
  return tx
    .select({
      channel: notificationDeliveries.channel,
      status: notificationDeliveries.status,
      reason: notificationDeliveries.reason,
      dueAt: notificationDeliveries.dueAt,
    })
    .from(notificationDeliveries)
    .where(
      unscoped(notificationDeliveries, eq(notificationDeliveries.notificationId, notificationId)),
    )
    .orderBy(notificationDeliveries.channel);
}

export async function platformsOf(
  userIds: readonly string[],
  tx: Executor = executor(),
): Promise<Map<string, DevicePlatform[]>> {
  const found = new Map<string, DevicePlatform[]>();
  if (userIds.length === 0) return found;
  const rows = await tx
    .selectDistinct({ userId: devices.userId, platform: devices.platform })
    .from(devices)
    .where(unscoped(devices, inArray(devices.userId, [...userIds])));
  for (const row of rows) found.set(row.userId, [...(found.get(row.userId) ?? []), row.platform]);
  return found;
}
