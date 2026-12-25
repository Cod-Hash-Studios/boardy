import { STATS_PLATFORMS } from "@app/types/modules/stats/enums";
import { sql } from "drizzle-orm";
import {
  bigint,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "../../db/schema/auth";

/**
 * A day is a `date` in `STATS_TIME_ZONE`, from the database's `now()`, never the
 * process's clock.
 *
 * The salted hash that ties a view to a person lives one day. Maintenance turns a past
 * day's raw rows into counts, then deletes them and the salt in one transaction
 * (`rollUpPastDays()`). Only counts and a person's days of use are kept 25 months.
 */

export const statsPlatformEnum = pgEnum("stats_platform", STATS_PLATFORMS);

/**
 * Shared by every replica: inserted `on conflict do nothing` then read again, so two
 * replicas' first views of a day hash under one salt.
 */
export const statsSalts = pgTable(
  "stats_salts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    day: date("day", { mode: "string" }).notNull(),
    salt: text("salt").notNull(),
  },
  (table) => [uniqueIndex("stats_salts_day_idx").on(table.day)],
);

const visitColumns = {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Write order: the cap reads its twentieth visitor by it. */
  position: bigint("position", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
  day: date("day", { mode: "string" }).notNull(),
  /** `sha256(salt ‖ address ‖ user agent)`, hex: today's visitor, unknown tomorrow. */
  visitor: text("visitor").notNull(),
  /** `sha256(salt ‖ address)`, hex: what the per-address visitor cap counts under. */
  source: text("source").notNull(),
  platform: statsPlatformEnum("platform").notNull(),
  /** A pattern of `STATS_PATTERNS`, never a path. */
  pattern: text("pattern").notNull(),
  /** The visit's first pattern. */
  entry: text("entry").notNull(),
  referrerHost: text("referrer_host"),
  utmSource: text("utm_source"),
  utmMedium: text("utm_medium"),
  utmCampaign: text("utm_campaign"),
};

/** Deleted once their day is counted. */
export const statsRawViews = pgTable("stats_raw_views", visitColumns, (table) => [
  // The cap's read.
  index("stats_raw_views_day_source_idx").on(table.day, table.source),
  // The rollup reads a day in parts by the hash's first digit.
  index("stats_raw_views_day_part_idx").on(table.day, sql`left(${table.visitor}, 1)`),
]);

/** A registry name with no property. Deleted once their day is counted. */
export const statsRawEvents = pgTable(
  "stats_raw_events",
  { ...visitColumns, name: text("name").notNull() },
  (table) => [
    index("stats_raw_events_day_idx").on(table.day),
    // The rollup's parts, as for views.
    index("stats_raw_events_day_part_idx").on(table.day, sql`left(${table.visitor}, 1)`),
  ],
);

/**
 * Kept 25 months. `stage` is null for a view and the event's name for an event.
 * `visitors` is an estimate of distinct visitors.
 */
export const statsDaily = pgTable(
  "stats_daily",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    day: date("day", { mode: "string" }).notNull(),
    pattern: text("pattern").notNull(),
    entry: text("entry").notNull(),
    referrerHost: text("referrer_host"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    platform: statsPlatformEnum("platform").notNull(),
    stage: text("stage"),
    visitors: integer("visitors").notNull(),
    views: integer("views").notNull(),
  },
  // For a window's read and the purge.
  (table) => [index("stats_daily_day_idx").on(table.day)],
);

/**
 * One row a day and platform however many requests, written `on conflict do nothing`.
 * The person's own data, gone with their account.
 */
export const statsActivityDays = pgTable(
  "stats_activity_days",
  {
    personId: uuid("person_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    platform: statsPlatformEnum("platform").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.personId, table.day, table.platform] }),
    // For the purge.
    index("stats_activity_days_day_idx").on(table.day),
  ],
);
