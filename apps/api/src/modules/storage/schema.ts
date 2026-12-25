import { sql } from "drizzle-orm";
import { bigint, check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { ObjectKey } from "./keys";

/**
 * The store's ledger: one row per object, committed before the upload, so no object exists
 * untracked. Another module's column naming an object references `key` here with
 * `ON DELETE RESTRICT` and is listed in its table's `objectColumns` (`db/tables.ts`).
 * Past its grace, the sweep deletes every object no listed column names, then its row.
 *
 * `global`, with an organization column but no foreign key to `organization`: the ledger
 * must outlive a purge so the purged objects get swept. Only the door writes it and only
 * the sweep reads it.
 */
export const storedObjects = pgTable(
  "stored_objects",
  {
    key: text("key").$type<ObjectKey>().primaryKey(),
    /** Kept after the organization is purged. */
    organizationId: uuid("organization_id").notNull(),
    /** A `STORAGE_RULES` purpose. */
    purpose: text("purpose").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    mediaType: text("media_type").notNull(),
    /** By the database's clock, which the sweep's grace is judged by. */
    storedAt: timestamp("stored_at", { withTimezone: true }).defaultNow().notNull(),
    /** Failed sweep deletes. */
    sweepAttempts: integer("sweep_attempts").default(0).notNull(),
  },
  (table) => [
    // The sweep's oldest-first order, and where it resumes within a run.
    index("stored_objects_stored_at_key_idx").on(table.storedAt, table.key),
    check("stored_objects_amounts", sql`${table.bytes} >= 0 and ${table.sweepAttempts} >= 0`),
  ],
);
