import type {
  DevicePlatform,
  NotificationChannel,
  NotificationDeliveryStatus,
} from "@app/types/modules/notifications/enums";
import { SECOND } from "@app/utils/time";
import { and, eq, exists, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import { fromNow, hasPassed } from "../../../db/age";
import { oldestFirst } from "../../../db/keyset";
import { one, oneOrNull } from "../../../db/returning";
import { user } from "../../../db/schema/auth";
import { type Executor, executor, locked, type Tx, unscoped } from "../../../db/tenant";
import {
  devices,
  notificationDeliveries,
  notificationPreferences,
  notificationSettings,
  notifications,
} from "../schema";

import { memberNow, NOTIFICATION_COLUMNS } from "./shared";

/*
 * The delivery queue: claimed a request at a time, leased, then settled.
 * The drain reads across people, so its queries are `unscoped` and name rows by id.
 */

/** For push, only the named installation's device is marked, or every device when none is named. */
export async function markDeliveryOpened(
  notificationId: string,
  channel: NotificationChannel,
  device: { userId: string; installationId: string } | null = null,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(notificationDeliveries)
    .set({ status: "opened", openedAt: sql`now()` })
    .where(
      unscoped(
        notificationDeliveries,
        eq(notificationDeliveries.notificationId, notificationId),
        eq(notificationDeliveries.channel, channel),
        inArray(notificationDeliveries.status, ["sent", "delivered"]),
        device && channel === "push"
          ? inArray(
              notificationDeliveries.deviceId,
              tx
                .select({ id: devices.id })
                .from(devices)
                .where(
                  unscoped(
                    devices,
                    eq(devices.userId, device.userId),
                    eq(devices.installationId, device.installationId),
                  ),
                ),
            )
          : undefined,
      ),
    );
}

/** True while a send has no Resend id written yet, so an incoming event may name an unknown id. */
export async function emailSendInFlight(tx: Executor = executor()): Promise<boolean> {
  const rows = await tx
    .select({ id: notificationDeliveries.id })
    .from(notificationDeliveries)
    .where(
      unscoped(
        notificationDeliveries,
        eq(notificationDeliveries.channel, "email"),
        isNull(notificationDeliveries.providerRef),
        eq(notificationDeliveries.status, "pending"),
        sql`${notificationDeliveries.leaseUntil} > now()`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** `null` when already planned (a second run of the job) or deleted. */
export async function claimPlan(notificationId: string, tx: Executor = executor()) {
  const row = await oneOrNull(
    tx
      .update(notifications)
      .set({ plannedAt: sql`now()` })
      .where(
        unscoped(
          notifications,
          eq(notifications.id, notificationId),
          isNull(notifications.plannedAt),
        ),
      )
      .returning({ ...NOTIFICATION_COLUMNS, inInbox: notifications.inInbox }),
  );
  if (!row) return null;
  const recipient = await one(
    tx
      .select({
        locale: user.locale,
        email: user.email,
        emailVerified: user.emailVerified,
        isAnonymous: user.isAnonymous,
      })
      .from(user)
      .where(unscoped(user, eq(user.id, row.userId)))
      .limit(1),
    "a notification's person outlives it",
  );
  return { ...row, recipient };
}

export type NewDelivery = {
  notificationId: string;
  channel: NotificationChannel;
  /** Push has one row per device. */
  deviceId?: string;
  platform?: DevicePlatform;
  priority: number;
  /** Absent means due now by the database's clock, which the drain judges by. */
  dueAt?: Date;
  sentAt?: Date;
  deliveredAt?: Date;
} & (
  | { status: "skipped"; reason: SkipReason }
  | { status: Exclude<NotificationDeliveryStatus, "skipped">; reason: string | null }
);

export async function insertDeliveries(
  rows: readonly NewDelivery[],
  tx: Executor = executor(),
): Promise<void> {
  if (rows.length === 0) return;
  await tx
    .insert(notificationDeliveries)
    .values([...rows])
    .onConflictDoNothing();
}

/**
 * The only reasons a skip may carry. `withdrawals.test.ts` classifies each
 * one, so a new reason must be added there too.
 */
export const SKIP_REASONS = [
  "preference",
  "address_stopped",
  "left_organization",
  "cancelled",
  "no_address",
  "no_device",
  "unconfigured",
  "unknown_type",
  "invalid_params",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/** Also the mark a cancel leaves on a row leased at the time (`skipWaitingDeliveries()`). */
export const REASON_CANCELLED = "cancelled" satisfies SkipReason;

/** Judged by the database's clock, as a wake's start is (`integrations/pg-boss/wake.ts`). */
function isDue() {
  return and(
    eq(notificationDeliveries.status, "pending"),
    hasPassed(notificationDeliveries.dueAt),
    or(isNull(notificationDeliveries.leaseUntil), hasPassed(notificationDeliveries.leaseUntil)),
  );
}

export interface ClaimedDelivery {
  id: string;
  notificationId: string;
  channel: NotificationChannel;
  deviceId: string | null;
  /** Includes this claim's attempt. */
  attempts: number;
}

/**
 * `lease` is `lease_until` as text, since a `Date` drops the microseconds
 * the settle's fence compares. `lapsesBy` is rounded up to the second.
 */
export interface Claim {
  lease: string;
  lapsesBy: Date;
  batch: boolean;
  rows: ClaimedDelivery[];
}

export interface RequestShape {
  /** Above 1 when the sender sends a broadcast's deliveries as one batch. */
  batch: number;
  /** Rows claimed together but sent one each, for a sender with no batch. */
  claim: number;
}

/**
 * Takes the queue's head, skipping locked rows rather than waiting on them.
 * A broadcast's first attempt claims up to `batch` of its rows as one batch.
 * A retry is always claimed alone, so a batch cut by a crash is resent row
 * by row.
 */
export async function claimRequest(
  channel: NotificationChannel,
  shape: RequestShape,
  leaseSeconds: number,
  tx: Tx,
): Promise<Claim | null> {
  const due = (...more: (SQL | undefined)[]) =>
    unscoped(notificationDeliveries, isDue(), eq(notificationDeliveries.channel, channel), ...more);
  const inOrder = [
    notificationDeliveries.priority,
    ...oldestFirst(notificationDeliveries.dueAt, notificationDeliveries.id),
  ] as const;
  const heads = await locked(
    notificationDeliveries,
    tx
      .select({
        id: notificationDeliveries.id,
        attempts: notificationDeliveries.attempts,
        // A scalar read, so the claim locks the delivery's row alone.
        broadcastId: sql<
          string | null
        >`(select ${notifications.broadcastId} from ${notifications} where ${notifications.id} = ${notificationDeliveries.notificationId})`,
      })
      .from(notificationDeliveries)
      .where(due())
      .orderBy(...inOrder)
      .limit(shape.batch > 1 ? 1 : Math.max(1, shape.claim)),
    { skipLocked: true },
  );
  const [head] = heads;
  if (!head) return null;
  const { broadcastId } = head;
  const batch = shape.batch > 1 && broadcastId !== null && head.attempts === 0;
  const ids = batch
    ? (
        await locked(
          notificationDeliveries,
          tx
            .select({ id: notificationDeliveries.id })
            .from(notificationDeliveries)
            .where(
              due(
                eq(notificationDeliveries.attempts, 0),
                inArray(
                  notificationDeliveries.notificationId,
                  tx
                    .select({ id: notifications.id })
                    .from(notifications)
                    .where(unscoped(notifications, eq(notifications.broadcastId, broadcastId))),
                ),
              ),
            )
            .orderBy(...inOrder)
            .limit(shape.batch),
          { skipLocked: true },
        )
      ).map(({ id }) => id)
    : heads.map(({ id }) => id);
  const rows = await tx
    .update(notificationDeliveries)
    .set({
      leaseUntil: fromNow({ seconds: leaseSeconds }),
      attempts: sql`${notificationDeliveries.attempts} + 1`,
    })
    .where(unscoped(notificationDeliveries, inArray(notificationDeliveries.id, ids)))
    .returning({
      id: notificationDeliveries.id,
      notificationId: notificationDeliveries.notificationId,
      channel: notificationDeliveries.channel,
      deviceId: notificationDeliveries.deviceId,
      attempts: notificationDeliveries.attempts,
      lease: sql<string>`${notificationDeliveries.leaseUntil}::text`,
      lapsesBy: sql<number>`ceil(extract(epoch from ${notificationDeliveries.leaseUntil}))::float8`,
    });
  const [first] = rows;
  if (!first) return null;
  return {
    lease: first.lease,
    lapsesBy: new Date(first.lapsesBy * SECOND),
    batch,
    rows: rows.map(({ lease: _, lapsesBy: __, ...row }) => row),
  };
}

/**
 * Read after the budget's wait, as things stand now. A pending row outlives
 * the choices its plan read, so a cancel, a membership loss, a turned-off
 * channel or a stopped address committed since must be seen here.
 */
export async function findSendable(
  deliveryIds: readonly string[],
  channel: NotificationChannel,
  tx: Executor = executor(),
) {
  if (deliveryIds.length === 0) return [];
  return tx
    .select({
      ...NOTIFICATION_COLUMNS,
      deliveryId: notificationDeliveries.id,
      cancelled: sql<boolean>`coalesce(${notificationDeliveries.reason} = ${REASON_CANCELLED}, false)`,
      locale: user.locale,
      email: user.email,
      stillMember: sql<boolean>`${or(isNull(notifications.organizationId), memberNow(tx))}`,
      ignoresChoices: notifications.ignoresChoices,
      choice: sql<boolean | null>`${tx
        .select({ enabled: notificationPreferences.enabled })
        .from(notificationPreferences)
        .where(
          unscoped(
            notificationPreferences,
            eq(notificationPreferences.userId, notifications.userId),
            eq(notificationPreferences.type, notifications.type),
            eq(notificationPreferences.channel, channel),
          ),
        )}`,
      addressStopped: sql<boolean>`${exists(
        tx
          .select({ one: sql`1` })
          .from(notificationSettings)
          .where(
            unscoped(
              notificationSettings,
              eq(notificationSettings.userId, notifications.userId),
              sql`${notificationSettings.stoppedEmail} = lower(${user.email})`,
            ),
          ),
      )}`,
    })
    .from(notificationDeliveries)
    .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
    .innerJoin(user, eq(user.id, notifications.userId))
    .where(unscoped(notificationDeliveries, inArray(notificationDeliveries.id, [...deliveryIds])));
}

/** `waitMs` counts from the database's clock, which `isDue()` judges by. */
export type DeliveryOutcome = {
  providerRef?: string | null;
  waitMs?: number;
  sent?: boolean;
} & (
  | { status: "skipped"; reason: SkipReason }
  | { status: Exclude<NotificationDeliveryStatus, "skipped">; reason?: string | null }
);

export interface Settle {
  id: string;
  attempts: number;
  outcome: DeliveryOutcome;
}

/** Sends every row as one parameter, so a settle is one statement. */
function recordsOf(values: readonly Record<string, unknown>[], columns: string): SQL {
  return sql`jsonb_to_recordset(${JSON.stringify(values)}::jsonb) as v(${sql.raw(columns)})`;
}

/**
 * Fenced on the lease and the attempt, so a drain whose lease lapsed cannot
 * overwrite a newer outcome. A row going back to pending keeps a cancel's
 * mark set meanwhile, so the next claim skips it.
 */
export async function settleDeliveries(
  lease: string,
  settles: readonly Settle[],
  tx: Executor = executor(),
): Promise<{ id: string; status: NotificationDeliveryStatus; dueAt: Date }[]> {
  if (settles.length === 0) return [];
  const marked = sql`${notificationDeliveries.reason} = ${REASON_CANCELLED}`;
  const waits = sql.raw(`v.s_status = 'pending'`);
  return tx
    .update(notificationDeliveries)
    .set({
      status: sql`v.s_status::notification_delivery_status`,
      reason: sql`case when ${waits} and ${marked} then ${REASON_CANCELLED} else v.s_reason end`,
      leaseUntil: null,
      providerRef: sql`case when v.s_has_ref then v.s_ref else ${notificationDeliveries.providerRef} end`,
      dueAt: sql`case when v.s_wait_ms is null then ${notificationDeliveries.dueAt} else now() + make_interval(secs => v.s_wait_ms / 1000.0) end`,
      sentAt: sql`case when v.s_sent then now() else ${notificationDeliveries.sentAt} end`,
    })
    .from(
      recordsOf(
        settles.map(({ id, attempts, outcome }) => ({
          s_id: id,
          s_attempts: attempts,
          s_status: outcome.status,
          s_reason: outcome.reason ?? null,
          s_has_ref: outcome.providerRef !== undefined,
          s_ref: outcome.providerRef ?? null,
          s_wait_ms: outcome.status === "pending" ? (outcome.waitMs ?? null) : null,
          s_sent: outcome.sent === true,
        })),
        "s_id uuid, s_attempts int, s_status text, s_reason text, s_has_ref boolean, s_ref text, s_wait_ms bigint, s_sent boolean",
      ),
    )
    .where(
      unscoped(
        notificationDeliveries,
        sql`${notificationDeliveries.id} = v.s_id`,
        // Two leases set in one clock tick read alike, so the attempt is fenced too.
        sql`${notificationDeliveries.attempts} = v.s_attempts`,
        sql`${notificationDeliveries.leaseUntil} = ${lease}::timestamptz`,
      ),
    )
    .returning({
      id: notificationDeliveries.id,
      status: notificationDeliveries.status,
      dueAt: notificationDeliveries.dueAt,
    });
}

/**
 * Undoes the claim and its attempt. Use it only when the provider cannot
 * have taken the send: never sent, or a 429 on the first ask. A send with
 * no verdict must be settled instead. A row a cancel marked meanwhile is skipped.
 */
export async function releaseClaim(
  lease: string,
  rows: readonly Pick<ClaimedDelivery, "id" | "attempts">[],
  wait: { waitMs: number; reason: string } | null = null,
  tx: Executor = executor(),
): Promise<{ id: string; status: NotificationDeliveryStatus; dueAt: Date }[]> {
  if (rows.length === 0) return [];
  const marked = sql`${notificationDeliveries.reason} = ${REASON_CANCELLED}`;
  return tx
    .update(notificationDeliveries)
    .set({
      status: sql`(case when ${marked} then 'skipped' else 'pending' end)::notification_delivery_status`,
      ...(wait
        ? { reason: sql`case when ${marked} then ${REASON_CANCELLED} else ${wait.reason} end` }
        : {
            reason: sql`case when ${marked} then ${REASON_CANCELLED} else ${notificationDeliveries.reason} end`,
          }),
      leaseUntil: null,
      attempts: sql`${notificationDeliveries.attempts} - 1`,
      ...(wait ? { dueAt: sql`now() + make_interval(secs => ${wait.waitMs / 1000})` } : {}),
    })
    .from(
      recordsOf(
        rows.map(({ id, attempts }) => ({ s_id: id, s_attempts: attempts })),
        "s_id uuid, s_attempts int",
      ),
    )
    .where(
      unscoped(
        notificationDeliveries,
        sql`${notificationDeliveries.id} = v.s_id`,
        sql`${notificationDeliveries.attempts} = v.s_attempts`,
        sql`${notificationDeliveries.leaseUntil} = ${lease}::timestamptz`,
      ),
    )
    .returning({
      id: notificationDeliveries.id,
      status: notificationDeliveries.status,
      dueAt: notificationDeliveries.dueAt,
    });
}
