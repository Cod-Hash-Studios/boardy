import { SHARE_ACCESS } from "@app/types/modules/access/enums";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { member, organization, user } from "../../db/schema/auth";

export const shareAccessEnum = pgEnum("share_access", SHARE_ACCESS);

/**
 * An access given on one project or one board of it (decision 0027). `projectId` and `boardId` name
 * rows of `projects` and `boards`, modules above this one: no foreign key, and their purge deletes the
 * shares through `archives`' subscribers. While the address is no member, the share holds it, so every
 * share to one address follows its one invitation, and opens when it is accepted.
 */
export const shares = pgTable(
  "share",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull(),
    boardId: uuid("board_id"),
    memberId: uuid("member_id").references(() => member.id, { onDelete: "cascade" }),
    pendingEmail: text("pending_email"),
    access: shareAccessEnum("access").notNull(),
    sharedByUserId: uuid("shared_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    revision: integer("revision").default(1).notNull(),
  },
  (table) => [
    check("share_one_holder", sql`(${table.memberId} is null) <> (${table.pendingEmail} is null)`),
    check("share_pending_email_lower", sql`${table.pendingEmail} = lower(${table.pendingEmail})`),
    index("share_organization_member_idx").on(table.organizationId, table.memberId),
    index("share_organization_pending_idx").on(table.organizationId, table.pendingEmail),
    index("share_organization_project_idx").on(table.organizationId, table.projectId),
    index("share_organization_board_idx").on(table.organizationId, table.boardId),
    index("share_member_id_idx").on(table.memberId),
    index("share_shared_by_idx").on(table.sharedByUserId),
    uniqueIndex("share_member_project_key")
      .on(table.memberId, table.projectId)
      .where(sql`${table.boardId} is null`),
    uniqueIndex("share_member_board_key")
      .on(table.memberId, table.boardId)
      .where(sql`${table.boardId} is not null`),
    uniqueIndex("share_pending_project_key")
      .on(table.organizationId, table.pendingEmail, table.projectId)
      .where(sql`${table.boardId} is null`),
    uniqueIndex("share_pending_board_key")
      .on(table.organizationId, table.pendingEmail, table.boardId)
      .where(sql`${table.boardId} is not null`),
  ],
);
