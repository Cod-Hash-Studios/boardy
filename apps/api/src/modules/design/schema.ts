import {
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "../../db/schema/auth";
import { boards } from "../boards/schema";
import type { Edit } from "./rewrite";

/** A file as the change found it and left it, and each text put in place of another. */
export interface ChangedFile {
  path: string;
  before: string;
  after: string;
  edits: Edit[];
}

/**
 * Tokens put in a board's files, or a component changed, as one change, and what undoes it (DSG-03,
 * DSG-12). The texts replaced alone are kept, never the files: one written again since is not
 * written over.
 */
export const designChanges = pgTable(
  "design_change",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    boardId: uuid("board_id").notNull(),
    files: jsonb("files").$type<ChangedFile[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("design_change_organization_id_id_idx").on(table.organizationId, table.id),
    foreignKey({
      name: "design_change_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("design_change_board_idx").on(table.organizationId, table.boardId),
  ],
);

/**
 * A component taken from another board (DSG-22): the file both held then, one row for each its
 * board ever took under that path, so the file that stands there, put back by an undo or a version,
 * says by its own SHA-256 what it is.
 */
export const designOrigins = pgTable(
  "design_origin",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    boardId: uuid("board_id").notNull(),
    /** The same on both boards. */
    path: text("path").notNull(),
    sourceBoardId: uuid("source_board_id").notNull(),
    sha256: text("sha256").notNull(),
    /** The file it was first written over, `null` for none: what stood before was not taken then. */
    replacedSha256: text("replaced_sha256"),
    /** The last time, when a file came back. */
    takenAt: timestamp("taken_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("design_origin_board_path_idx").on(
      table.organizationId,
      table.boardId,
      table.path,
      table.sha256,
    ),
    foreignKey({
      name: "design_origin_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
  ],
);
