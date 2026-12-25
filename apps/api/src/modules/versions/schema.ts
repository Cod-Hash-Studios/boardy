import { VERSION_KINDS } from "@app/types/modules/versions/enums";
import {
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "../../db/schema/auth";
import { boards } from "../boards/schema";
import type { VersionSnapshot } from "./snapshot";

export const boardVersionKindEnum = pgEnum("board_version_kind", VERSION_KINDS);

/**
 * A state a board went through (HIS-01): its pages, what each held and where each screen stood,
 * with the file each showed, as one stored document, never a row per screen. The files it names are
 * held by `screens` while the version lives. An automatic one expires; a named one stays as long as
 * the board.
 */
export const boardVersions = pgTable(
  "board_version",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    boardId: uuid("board_id").notNull(),
    kind: boardVersionKindEnum("kind").notNull(),
    name: text("name"),
    madeByUserId: uuid("made_by_user_id").references(() => user.id, { onDelete: "set null" }),
    /** The agent link whose pass it closes, and its name then: the history says it as it was. */
    agentLinkId: uuid("agent_link_id"),
    agentName: text("agent_name"),
    snapshot: jsonb("snapshot").$type<VersionSnapshot>().notNull(),
    /** Screens written, added or removed since the version before it. */
    screensChanged: integer("screens_changed").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    /** Null for a named version, which stays as long as its board. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("board_version_organization_id_id_idx").on(table.organizationId, table.id),
    foreignKey({
      name: "board_version_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    // A board's history, the newest first.
    index("board_version_board_created_idx").on(
      table.organizationId,
      table.boardId,
      table.createdAt,
    ),
    index("board_version_expires_idx").on(table.expiresAt),
    index("board_version_made_by_idx").on(table.madeByUserId),
  ],
);

/**
 * What a person deleted for good on a board (`archives`' purge by `erase`): every version of that
 * board, read or restored, leaves it out, with what it held. The stored documents are never rewritten.
 */
export const boardVersionErasures = pgTable(
  "board_version_erasure",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    boardId: uuid("board_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    erasedAt: timestamp("erased_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.boardId, table.subjectId] }),
    foreignKey({
      name: "board_version_erasure_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("board_version_erasure_organization_board_idx").on(table.organizationId, table.boardId),
  ],
);
