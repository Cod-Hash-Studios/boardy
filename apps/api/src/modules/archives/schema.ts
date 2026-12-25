import { ARCHIVED_KINDS } from "@app/types/modules/archives/enums";
import {
  bigint,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "../../db/schema/auth";

export const archivedKindEnum = pgEnum("archived_kind", ARCHIVED_KINDS);

/**
 * What was deleted in an organization, by whom and from where, for 30 days (Deletion). The subject's own row stays in its owner's table, marked archived; this row says it waits.
 */
export const archiveEntries = pgTable(
  "archive_entry",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: archivedKindEnum("kind").notNull(),
    subjectId: uuid("subject_id").notNull(),
    label: text("label").notNull(),
    /** Its holder when deleted, by name, as the page says it (ARC-06). */
    placeKind: text("place_kind"),
    placeName: text("place_name"),
    holds: integer("holds"),
    /** Where it was, for its owner's restore: ids and a place on its page. */
    within: jsonb("within").$type<Record<string, unknown>>().default({}).notNull(),
    deletedByUserId: uuid("deleted_by_user_id").references(() => user.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }).defaultNow().notNull(),
    purgeAfter: timestamp("purge_after", { withTimezone: true }).notNull(),
    /** Breaks `deleted_at` ties in the page (`db/keyset.ts`). */
    position: bigint("position", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
  },
  (table) => [
    index("archive_entry_organization_deleted_idx").on(table.organizationId, table.deletedAt),
    index("archive_entry_purge_after_idx").on(table.purgeAfter),
    index("archive_entry_deleted_by_idx").on(table.deletedByUserId),
    uniqueIndex("archive_entry_subject_key").on(table.kind, table.subjectId),
  ],
);
