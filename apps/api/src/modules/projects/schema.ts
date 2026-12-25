import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "../../db/schema/auth";

/** An organization's project: its name and its logo. Archived, it answers no one (`archives`). */
export const projects = pgTable(
  "project",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** `#rrggbb`: any colour, the dialog's swatches or the person's own. */
    logoColor: text("logo_color").notNull(),
    /**
     * The logo's image as a `data:` URL, small enough to travel with the row (`PROJECT_LIMITS`,
     * `logoImageBytes`); none, the logo is the name's first letter on its colour.
     */
    logoImage: text("logo_image"),
    /**
     * Its design rules, `rules.md` to its agents: short enough to travel with the row
     * (`PROJECT_LIMITS`, `rulesBytes`), read by their own query alone; none, `null`.
     */
    rules: text("rules"),
    createdByUserId: uuid("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    revision: integer("revision").default(1).notNull(),
  },
  (table) => [
    // What a board's composite key names, so a board never names another organization's project.
    uniqueIndex("project_organization_id_id_idx").on(table.organizationId, table.id),
    // The drawer: an organization's live projects by name.
    index("project_organization_archived_name_idx").on(
      table.organizationId,
      table.archivedAt,
      table.name,
    ),
    index("project_created_by_idx").on(table.createdByUserId),
    check("project_logo_color_hex", sql`${table.logoColor} ~ '^#[0-9a-f]{6}$'`),
  ],
);
