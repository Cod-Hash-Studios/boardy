import { LIMITS } from "@app/types";
import type { DevicePlatform } from "@app/types/modules/notifications/enums";
import { eq, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { type Age, olderThan } from "../../../db/age";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../../db/batch";
import { latestFirst } from "../../../db/keyset";
import { one, oneOrNull } from "../../../db/returning";
import { type Executor, executor, unscoped } from "../../../db/tenant";
import { devices, notificationDeliveries } from "../schema";

const DEVICE_COLUMNS = {
  id: devices.id,
  installationId: devices.installationId,
  platform: devices.platform,
  appVersion: devices.appVersion,
  lastSeenAt: devices.lastSeenAt,
};

export type DeviceRow = {
  id: string;
  installationId: string;
  platform: DevicePlatform;
  appVersion: string | null;
  lastSeenAt: Date;
};

export interface DeviceUpload {
  userId: string;
  installationId: string;
  sessionId: string;
  fid: string;
  platform: DevicePlatform;
  appVersion: string | null;
}

/**
 * An FID reaches one person only, so another holder's row goes first, as
 * on a shared phone's next sign-in. Must run in a transaction, since the
 * advisory lock is transaction-scoped.
 */
export async function upsertDevice(
  upload: DeviceUpload,
  tx: Executor = executor(),
): Promise<DeviceRow> {
  // Two concurrent uploads of one FID would both insert, and the second would hit
  // the FID's unique index rather than the upsert's. Serialized, the second updates.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('device-fid:' || ${upload.fid}, 0))`,
  );
  await tx.delete(devices).where(
    // The last person to upload an FID is the one it reaches.
    unscoped(
      devices,
      eq(devices.fid, upload.fid),
      or(ne(devices.userId, upload.userId), ne(devices.installationId, upload.installationId)),
    ),
  );
  const row = await one(
    tx
      .insert(devices)
      .values({ ...upload })
      .onConflictDoUpdate({
        target: [devices.userId, devices.installationId],
        set: {
          fid: upload.fid,
          sessionId: upload.sessionId,
          platform: upload.platform,
          appVersion: upload.appVersion,
          lastSeenAt: sql`now()`,
        },
      })
      .returning(DEVICE_COLUMNS),
    "an upsert answers its row",
  );
  const kept = tx
    .select({ id: devices.id })
    .from(devices)
    .where(unscoped(devices, eq(devices.userId, upload.userId)))
    .orderBy(...latestFirst(devices.lastSeenAt, devices.id))
    .limit(LIMITS.devicesPerPerson);
  await tx
    .delete(devices)
    .where(unscoped(devices, eq(devices.userId, upload.userId), notInArray(devices.id, kept)));
  return row;
}

export async function deleteDeviceOf(
  userId: string,
  installationId: string,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .delete(devices)
    .where(
      unscoped(devices, eq(devices.userId, userId), eq(devices.installationId, installationId)),
    );
}

export async function listDevicesOf(
  userId: string,
  tx: Executor = executor(),
): Promise<{ id: string; platform: DevicePlatform }[]> {
  return tx
    .select({ id: devices.id, platform: devices.platform })
    .from(devices)
    .where(unscoped(devices, eq(devices.userId, userId)));
}

export async function findDeviceAddress(
  deviceId: string,
  tx: Executor = executor(),
): Promise<{ fid: string; platform: DevicePlatform } | null> {
  return oneOrNull(
    tx
      .select({ fid: devices.fid, platform: devices.platform })
      .from(devices)
      .where(unscoped(devices, eq(devices.id, deviceId)))
      .limit(1),
  );
}

/** Matches the FID too, so a device re-uploaded with a fresh FID meanwhile stays. */
export async function deleteDeadDevice(
  device: { id: string; fid: string },
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .delete(devices)
    .where(unscoped(devices, eq(devices.id, device.id), eq(devices.fid, device.fid)));
}

export async function deleteDevicesOfSessions(
  sessionIds: readonly string[],
  tx: Executor = executor(),
): Promise<void> {
  if (sessionIds.length === 0) return;
  await tx.delete(devices).where(unscoped(devices, inArray(devices.sessionId, [...sessionIds])));
}

export async function deleteDevicesOf(
  userId: string,
  keep: string | null,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .delete(devices)
    .where(
      unscoped(
        devices,
        eq(devices.userId, userId),
        keep ? or(isNull(devices.sessionId), ne(devices.sessionId, keep)) : undefined,
      ),
    );
}

function deviceOf(userId: string, installationId: string, tx: Executor) {
  return tx
    .select({ id: devices.id })
    .from(devices)
    .where(
      unscoped(devices, eq(devices.userId, userId), eq(devices.installationId, installationId)),
    );
}

/** Reported by the client, since FCM tells the server nothing after accepting a message. */
export async function markPushDelivered(
  notificationId: string,
  device: { userId: string; installationId: string },
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(notificationDeliveries)
    .set({ status: "delivered", deliveredAt: sql`now()` })
    .where(
      unscoped(
        notificationDeliveries,
        eq(notificationDeliveries.notificationId, notificationId),
        eq(notificationDeliveries.channel, "push"),
        inArray(
          notificationDeliveries.deviceId,
          deviceOf(device.userId, device.installationId, tx),
        ),
        eq(notificationDeliveries.status, "sent"),
      ),
    );
}

/** FCM drops an address left unused this long. */
export function deleteDevicesUnseenFor(age: Age, options: BatchOptions = {}): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteDevicesUnseenFor",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(devices)
        .where(
          unscoped(
            devices,
            inArray(
              devices.id,
              tx
                .select({ id: devices.id })
                .from(devices)
                .where(olderThan(devices.lastSeenAt, age))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ id: devices.id }),
  }).then(rowsRead);
}
