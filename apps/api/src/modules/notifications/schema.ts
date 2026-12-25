import type { NotificationParamsJson } from "@app/types";
import {
  DEVICE_PLATFORMS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_DELIVERY_STATUS,
} from "@app/types/modules/notifications/enums";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, session, user } from "../../db/schema/auth";

/* Every row is a person's own: deleted with their account, and with the organization it concerns. */

export const notificationChannelEnum = pgEnum("notification_channel", NOTIFICATION_CHANNELS);
export const notificationDeliveryStatusEnum = pgEnum(
  "notification_delivery_status",
  NOTIFICATION_DELIVERY_STATUS,
);
export const devicePlatformEnum = pgEnum("device_platform", DEVICE_PLATFORMS);

/**
 * `type` is `text`, not an enum: the registry grows with the product, and a
 * row whose type a later release removed must be hidden, not refused by a cast.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    position: bigint("position", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id").references(() => organization.id, {
      onDelete: "cascade",
    }),
    type: text("type").notNull(),
    params: jsonb("params").$type<NotificationParamsJson>().notNull(),
    dedupeKey: text("dedupe_key"),
    /** No foreign key: `broadcasts` depends on this module, never the reverse, and is never deleted. */
    broadcastId: uuid("broadcast_id"),
    inInbox: boolean("in_inbox").notNull(),
    /** Set for a broadcast's test send, so the drain skips re-reading the admin's choices. */
    ignoresChoices: boolean("ignores_choices").default(false).notNull(),
    plannedAt: timestamp("planned_at", { withTimezone: true }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("notifications_user_id_created_at_position_idx").on(
      table.userId,
      table.createdAt,
      table.position,
    ),
    // Nulls distinct: a row without a key is never a duplicate.
    uniqueIndex("notifications_user_id_type_dedupe_key_idx").on(
      table.userId,
      table.type,
      table.dedupeKey,
    ),
    index("notifications_organization_id_idx").on(table.organizationId),
    // A batch that runs again writes nobody twice.
    uniqueIndex("notifications_broadcast_id_user_id_idx").on(table.broadcastId, table.userId),
    index("notifications_created_at_idx").on(table.createdAt),
  ],
);

/** Written only where the choice differs from the type's default. */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    channel: notificationChannelEnum("channel").notNull(),
    enabled: boolean("enabled").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.type, table.channel] })],
);

/** Also holds the revision every change to the person's choices is checked against. */
export const notificationSettings = pgTable(
  "notification_settings",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    timeZone: text("time_zone"),
    quietFrom: smallint("quiet_from"),
    quietTo: smallint("quiet_to"),
    revision: integer("revision").default(1).notNull(),
    /**
     * A permanently bounced address. A new address lifts it. It is not a
     * choice, so it does not move the revision.
     */
    stoppedEmail: text("stopped_email"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      "notification_settings_quiet_hours",
      sql`(${table.quietFrom} is null and ${table.quietTo} is null) or (${table.quietFrom} between 0 and 1439 and ${table.quietTo} between 0 and 1439 and ${table.quietFrom} <> ${table.quietTo})`,
    ),
  ],
);

/**
 * `fid` is unique, so a shared phone's next person takes the device over.
 * A sign-out, a revocation or a ban deletes it, but a session's expiry only
 * unlinks it (`SET NULL`).
 */
export const devices = pgTable(
  "devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    installationId: uuid("installation_id").notNull(),
    sessionId: uuid("session_id").references(() => session.id, { onDelete: "set null" }),
    fid: text("fid").notNull(),
    platform: devicePlatformEnum("platform").notNull(),
    appVersion: text("app_version"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("devices_user_id_installation_id_idx").on(table.userId, table.installationId),
    uniqueIndex("devices_fid_idx").on(table.fid),
    index("devices_session_id_idx").on(table.sessionId),
    index("devices_last_seen_at_idx").on(table.lastSeenAt),
  ],
);

/** `priority` is the category's rank, `account` first, which the drain claims by. */
export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    notificationId: uuid("notification_id")
      .notNull()
      .references(() => notifications.id, { onDelete: "cascade" }),
    channel: notificationChannelEnum("channel").notNull(),
    /** Also `null` once the device is deleted. */
    deviceId: uuid("device_id").references(() => devices.id, { onDelete: "set null" }),
    platform: devicePlatformEnum("platform"),
    priority: smallint("priority").notNull(),
    status: notificationDeliveryStatusEnum("status").notNull(),
    /** One of `SKIP_REASONS`, or a provider's code. */
    reason: text("reason"),
    providerRef: text("provider_ref"),
    dueAt: timestamp("due_at", { withTimezone: true }).defaultNow().notNull(),
    attempts: integer("attempts").default(0).notNull(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("notification_deliveries_notification_id_idx").on(table.notificationId),
    // Nulls distinct, so two deleted devices (`SET NULL`) never collide.
    uniqueIndex("notification_deliveries_one_per_device_idx").on(
      table.notificationId,
      table.channel,
      table.deviceId,
    ),
    index("notification_deliveries_device_id_idx").on(table.deviceId),
    // A second plan writes no second in-app or email row.
    uniqueIndex("notification_deliveries_one_per_channel_idx")
      .on(table.notificationId, table.channel)
      .where(sql`${table.channel} <> 'push'`),
    index("notification_deliveries_pending_idx")
      .on(table.priority, table.dueAt)
      .where(sql`${table.status} = 'pending'`),
    // For the webhook. Partial, since most rows hold no provider id.
    index("notification_deliveries_provider_ref_idx")
      .on(table.providerRef)
      .where(sql`${table.providerRef} is not null`),
  ],
);

/** Dedupes the provider's callbacks by event id. Kept as long as a notification. */
export const notificationEmailEvents = pgTable(
  "notification_email_events",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("notification_email_events_received_at_idx").on(table.receivedAt)],
);
