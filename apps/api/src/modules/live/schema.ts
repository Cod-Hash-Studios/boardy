import { foreignKey, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organization, user } from "../../db/schema/auth";
import { boardPages, boards } from "../boards/schema";

/**
 * What a person looks at on a board, one row per open tab, for `agents`' `context` tool: read by
 * that person's own caller alone, from any instance. Written when it changes, at most once a
 * second, `refreshed_at` touched at each heartbeat, deleted when the tab leaves; a row not
 * refreshed for three heartbeats is stale (its instance stopped) and swept by the cleanup.
 */
export const liveContext = pgTable(
  "live_context",
  {
    /** The tab, as its room names it. */
    connection: text("connection").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    boardId: uuid("board_id").notNull(),
    pageId: uuid("page_id").notNull(),
    selection: jsonb("selection").$type<string[]>().notNull(),
    view: jsonb("view").$type<{ x: number; y: number; w: number; h: number }>().notNull(),
    refreshedAt: timestamp("refreshed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "live_context_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "live_context_page_fk",
      columns: [table.organizationId, table.pageId],
      foreignColumns: [boardPages.organizationId, boardPages.id],
    }).onDelete("cascade"),
    // A person's freshest context in an organization.
    index("live_context_person_idx").on(table.organizationId, table.userId, table.refreshedAt),
    index("live_context_refreshed_idx").on(table.refreshedAt),
    // Every key indexed, so a person's, a board's or a page's deletion finds its rows.
    index("live_context_user_idx").on(table.userId),
    index("live_context_board_idx").on(table.organizationId, table.boardId),
    index("live_context_page_idx").on(table.organizationId, table.pageId),
  ],
);
