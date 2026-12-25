import type { ElementNameDTO } from "@app/types/modules/screens/dto";
import { sql } from "drizzle-orm";
import {
  check,
  doublePrecision,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "../../db/schema/auth";
import { boards } from "../boards/schema";
import { screens } from "../screens/schema";

/** The element a thread is about: its id in the screen's file, and what it was when it was named. */
export type ThreadElement = ElementNameDTO & { id: string };

/**
 * A thread pinned on a screen (CMT-02), at a share of its width and height. It has no archive state
 * of its own: it reads its screen's, and goes with the screen when that is deleted for good
 * (CMT-11). Handed to an agent link (CMT-04), it names the link by its id alone: `agents`, which
 * depends on this module, takes the thread back when the link is withdrawn (CMT-10).
 */
export const commentThreads = pgTable(
  "comment_thread",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** The screen's board, kept beside it: a board's threads are read by one index. */
    boardId: uuid("board_id").notNull(),
    screenId: uuid("screen_id").notNull(),
    x: doublePrecision("x").notNull(),
    y: doublePrecision("y").notNull(),
    element: jsonb("element").$type<ThreadElement>(),
    /** Once looked for, found or not: under a pin older than its screen's file, none is guessed. */
    elementSoughtAt: timestamp("element_sought_at", { withTimezone: true }),
    /** Kept when the person's share is withdrawn (CMT-12); null once their account is gone. */
    createdByUserId: uuid("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    handedToAgentLinkId: uuid("handed_to_agent_link_id"),
    handedByUserId: uuid("handed_by_user_id").references(() => user.id, { onDelete: "set null" }),
    /** Set by the agent holding it (CMT-06), cleared when it is handed again. */
    handledAt: timestamp("handled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("comment_thread_organization_id_id_idx").on(table.organizationId, table.id),
    foreignKey({
      name: "comment_thread_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "comment_thread_screen_fk",
      columns: [table.organizationId, table.screenId],
      foreignColumns: [screens.organizationId, screens.id],
    }).onDelete("cascade"),
    // A board's open threads, and its resolved ones.
    index("comment_thread_board_resolved_idx").on(
      table.organizationId,
      table.boardId,
      table.resolvedAt,
    ),
    index("comment_thread_organization_screen_idx").on(table.organizationId, table.screenId),
    // An agent's queue.
    index("comment_thread_handed_idx").on(table.handedToAgentLinkId, table.handledAt),
    index("comment_thread_created_by_idx").on(table.createdByUserId),
    index("comment_thread_handed_by_idx").on(table.handedByUserId),
    check(
      "comment_thread_place",
      sql`${table.x} >= 0 and ${table.x} <= 1 and ${table.y} >= 0 and ${table.y} <= 1`,
    ),
  ],
);

/** One remark of a thread, by a person or by an agent link acting for one. */
export const comments = pgTable(
  "comment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id").notNull(),
    /** The person who wrote it, or the one the agent acted for; null once their account is gone. */
    authorUserId: uuid("author_user_id").references(() => user.id, { onDelete: "set null" }),
    authorAgentLinkId: uuid("author_agent_link_id"),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "comment_thread_fk",
      columns: [table.organizationId, table.threadId],
      foreignColumns: [commentThreads.organizationId, commentThreads.id],
    }).onDelete("cascade"),
    index("comment_thread_created_idx").on(table.organizationId, table.threadId, table.createdAt),
    index("comment_author_idx").on(table.authorUserId),
  ],
);
