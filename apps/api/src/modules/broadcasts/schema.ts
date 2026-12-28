import type { BroadcastCopy } from "@app/types";
import type { BroadcastCountDTO } from "@app/types/modules/broadcasts/dto";
import {
  BROADCAST_CANCEL_REASONS,
  BROADCAST_STATUS,
  BROADCAST_TARGET_KINDS,
} from "@app/types/modules/broadcasts/enums";
import {
  DEVICE_PLATFORMS,
  type DevicePlatform,
  NOTIFICATION_CHANNELS,
  type NotificationChannel,
} from "@app/types/modules/notifications/enums";
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "../../db/schema/auth";

export const broadcastStatusEnum = pgEnum("broadcast_status", BROADCAST_STATUS);
export const broadcastTargetKindEnum = pgEnum("broadcast_target_kind", BROADCAST_TARGET_KINDS);
export const broadcastCancelReasonEnum = pgEnum(
  "broadcast_cancel_reason",
  BROADCAST_CANCEL_REASONS,
);

/** What a row may name: French, which the product spoke until 2026-12-27, stays in the older ones. */
const STORED_LOCALES = ["fr", "en"] as const;

/**
 * A platform table. The target is columns, not `jsonb`, so a deleted account
 * or organization clears what names it. Never deleted: its counts are frozen
 * into `totals` before the notifications' purge.
 */
export const broadcasts = pgTable(
  "broadcasts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    position: bigint("position", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    status: broadcastStatusEnum("status").default("draft").notNull(),
    copy: jsonb("copy").$type<BroadcastCopy>().notNull(),
    link: text("link"),
    channels: text("channels").array().$type<NotificationChannel[]>().notNull(),
    targetKind: broadcastTargetKindEnum("target_kind").notNull(),
    targetOrganizationId: uuid("target_organization_id").references(() => organization.id, {
      onDelete: "set null",
    }),
    targetUserId: uuid("target_user_id").references(() => user.id, { onDelete: "set null" }),
    targetSegment: text("target_segment"),
    targetPlatforms: text("target_platforms").array().$type<DevicePlatform[]>().notNull(),
    targetLocales: text("target_locales").array().notNull(),
    sendAt: timestamp("send_at", { withTimezone: true }),
    fanoutCursor: uuid("fanout_cursor"),
    /** `null` while the counts are read live. */
    totals: jsonb("totals").$type<{ recipients: number; counts: BroadcastCountDTO[] }>(),
    createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    scheduledBy: uuid("scheduled_by").references(() => user.id, { onDelete: "set null" }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => user.id, { onDelete: "set null" }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: broadcastCancelReasonEnum("cancel_reason"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    revision: integer("revision").default(1).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("broadcasts_created_at_position_idx").on(table.createdAt, table.position),
    index("broadcasts_due_idx")
      .on(table.status, table.sendAt)
      .where(sql`${table.status} in ('scheduled', 'sending')`),
    index("broadcasts_target_organization_id_idx").on(table.targetOrganizationId),
    index("broadcasts_target_user_id_idx").on(table.targetUserId),
    index("broadcasts_created_by_idx").on(table.createdBy),
    index("broadcasts_scheduled_by_idx").on(table.scheduledBy),
    index("broadcasts_cancelled_by_idx").on(table.cancelledBy),
    // An organization or person id may be cleared later by a deletion's
    // `SET NULL`, so null is allowed. The broadcast then reaches nobody.
    check(
      "broadcasts_target",
      sql`(${table.targetKind} = 'segment') = (${table.targetSegment} is not null)`,
    ),
    // `text` arrays checked here, since the enum types belong to the notifications module.
    check(
      "broadcasts_lists",
      sql`${table.channels} <@ ${sql.raw(`array[${NOTIFICATION_CHANNELS.map((c) => `'${c}'`).join(", ")}]::text[]`)} and ${table.targetPlatforms} <@ ${sql.raw(`array[${DEVICE_PLATFORMS.map((p) => `'${p}'`).join(", ")}]::text[]`)} and ${table.targetLocales} <@ ${sql.raw(`array[${STORED_LOCALES.map((l) => `'${l}'`).join(", ")}]::text[]`)}`,
    ),
    check(
      "broadcasts_cancelled",
      sql`(${table.status} = 'cancelled') = (${table.cancelReason} is not null)`,
    ),
  ],
);
