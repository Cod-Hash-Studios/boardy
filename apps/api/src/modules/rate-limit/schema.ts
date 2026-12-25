import { index, integer, pgTable, real, text, timestamp } from "drizzle-orm/pg-core";

/** Fixed-window counters for every throttle in the app. */
export const throttle = pgTable(
  "throttle",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  },
  // For the cleanup, which scans one row per key ever seen.
  (table) => [index("throttle_window_start_idx").on(table.windowStart)],
);

/**
 * Token buckets, spent several at once or not at all (`spendBuckets()`): a missing row is a full
 * bucket, so the cleanup deletes one untouched a day.
 */
export const throttleBucket = pgTable(
  "throttle_bucket",
  {
    key: text("key").primaryKey(),
    tokens: real("tokens").notNull(),
    refilledAt: timestamp("refilled_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("throttle_bucket_refilled_at_idx").on(table.refilledAt)],
);
