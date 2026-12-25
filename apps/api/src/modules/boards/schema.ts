import type { BoardHeld, BoardObject } from "@app/types/modules/boards/dto";
import { NODE_KINDS, PUBLICATION_DEVICES } from "@app/types/modules/boards/enums";
import { sql } from "drizzle-orm";
import {
  check,
  doublePrecision,
  foreignKey,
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
import { projects } from "../projects/schema";

export const boardNodeKindEnum = pgEnum("board_node_kind", NODE_KINDS);
export const boardPublicationDeviceEnum = pgEnum("board_publication_device", PUBLICATION_DEVICES);

/** A project's board. Archived, or its project archived, it answers no one (`archives`). */
export const boards = pgTable(
  "board",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /** A change of its pages, its name, its arrangement: the card's "last change" (PRJ-08). */
    lastChangedAt: timestamp("last_changed_at", { withTimezone: true }).defaultNow().notNull(),
    /** A person's last batch, which `versions`' pause job reads; an agent's sets none. */
    lastHandChangeAt: timestamp("last_hand_change_at", { withTimezone: true }),
    /**
     * The agent's pass under way (AGT-09): the link writing, its name as the pass began and its last
     * write. All three null once `versions` kept the pass as a version.
     */
    openPassLinkId: uuid("open_pass_link_id"),
    openPassAgent: text("open_pass_agent"),
    openPassAt: timestamp("open_pass_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    revision: integer("revision").default(1).notNull(),
    /** What its pages are drawn on, `#rrggbb` (BRD-42); null for the page's own. */
    background: text("background"),
    /**
     * The token of its public link (BRD-41), in clear: who may share reads it again at each visit.
     * Null while the board is private, as every board is until its link is made.
     */
    publicToken: text("public_token"),
  },
  (table) => [
    uniqueIndex("board_organization_id_id_idx").on(table.organizationId, table.id),
    uniqueIndex("board_public_token_idx").on(table.publicToken),
    foreignKey({
      name: "board_project_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("cascade"),
    // A project's home: its live boards by name (PRJ-05).
    index("board_organization_project_archived_name_idx").on(
      table.organizationId,
      table.projectId,
      table.archivedAt,
      table.name,
    ),
    index("board_last_hand_change_idx").on(table.lastHandChangeAt),
    check("board_background_hex", sql`${table.background} ~ '^#[0-9a-f]{6}$'`),
    check(
      "board_open_pass_whole",
      sql`(${table.openPassLinkId} is null) = (${table.openPassAt} is null) and (${table.openPassLinkId} is null) = (${table.openPassAgent} is null)`,
    ),
  ],
);

/** A board's page, its tabs in `position` order (BRD-02). */
export const boardPages = pgTable(
  "board_page",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    boardId: uuid("board_id").notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    revision: integer("revision").default(1).notNull(),
  },
  (table) => [
    uniqueIndex("board_page_organization_id_id_idx").on(table.organizationId, table.id),
    foreignKey({
      name: "board_page_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("board_page_organization_board_idx").on(table.organizationId, table.boardId),
    index("board_page_board_position_idx").on(table.boardId, table.position),
  ],
);

/**
 * A page's zone, section or object, its place in the page's coordinates. A section sits in a zone or a
 * section, one level deeper, down to four (BRD-03), or on the page itself, at the first level; a zone
 * sits on the page. An object sits in a zone or a section, or on the page itself, its depth always 0. It is
 * deleted, never archived: it comes back through the history (Deletion).
 */
export const boardNodes = pgTable(
  "board_node",
  {
    /** Made by the client, so a later change of the same batch names it. */
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    pageId: uuid("page_id").notNull(),
    kind: boardNodeKindEnum("kind").notNull(),
    parentId: uuid("parent_id"),
    depth: integer("depth").notNull(),
    name: text("name").default("").notNull(),
    x: doublePrecision("x").notNull(),
    y: doublePrecision("y").notNull(),
    w: doublePrecision("w").notNull(),
    h: doublePrecision("h").notNull(),
    object: jsonb("object").$type<BoardObject>(),
    /** A zone's or a section's groups, lock and layer (BRD-52), null with none; an object's are in `object`. */
    held: jsonb("held").$type<BoardHeld>(),
    /** Its own colour, `#rrggbb`; null for the page's default. */
    color: text("color"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    revision: integer("revision").default(1).notNull(),
    /**
     * The page revision of the batch that last wrote its place (`x`, `y`, `w`, `h`, its parent) by
     * hand, or created or restored it; its look (its name, an object's drawing). A change whose base
     * is older is set aside `changed` (`docs/features/boards/board.md`, BRD-29). Never written by the
     * reflow nor a drawing: the layout keeping its gaps is no one's hand. 0: no batch since.
     */
    placeChangedIn: integer("place_changed_in").default(0).notNull(),
    lookChangedIn: integer("look_changed_in").default(0).notNull(),
  },
  (table) => [
    uniqueIndex("board_node_organization_id_id_idx").on(table.organizationId, table.id),
    foreignKey({
      name: "board_node_page_fk",
      columns: [table.organizationId, table.pageId],
      foreignColumns: [boardPages.organizationId, boardPages.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "board_node_parent_fk",
      columns: [table.organizationId, table.parentId],
      foreignColumns: [table.organizationId, table.id],
    }).onDelete("cascade"),
    check("board_node_depth", sql`${table.depth} between 0 and 4`),
    check("board_node_color_hex", sql`${table.color} ~ '^#[0-9a-f]{6}$'`),
    check(
      "board_node_shape",
      sql`case ${table.kind}
        when 'zone' then ${table.parentId} is null and ${table.depth} = 0 and ${table.object} is null
        when 'section' then ${table.depth} >= 1 and ${table.object} is null
        else ${table.depth} = 0 and ${table.held} is null and ${table.object} is not null and ${table.archivedAt} is null
      end`,
    ),
    index("board_node_organization_page_idx").on(table.organizationId, table.pageId),
    index("board_node_page_archived_idx").on(table.pageId, table.archivedAt),
    index("board_node_organization_parent_idx").on(table.organizationId, table.parentId),
  ],
);

/**
 * A prototype of a board published at an address of its own (BRD-70). Cut, its row is deleted and its
 * token names nothing ever again. Archived, what it shows closes it and leaves its row alone, so a
 * restore opens it again.
 */
export const boardPublications = pgTable(
  "board_publication",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    boardId: uuid("board_id").notNull(),
    pageId: uuid("page_id").notNull(),
    /** Null for the whole page: a section gone for good takes the row, never opening the page. */
    sectionId: uuid("section_id"),
    startScreenId: uuid("start_screen_id"),
    name: text("name").notNull(),
    device: boardPublicationDeviceEnum("device").default("auto").notNull(),
    /** In clear, as a board's public token is: who may share reads it again at each visit. */
    token: text("token").notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("board_publication_token_idx").on(table.token),
    foreignKey({
      name: "board_publication_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "board_publication_page_fk",
      columns: [table.organizationId, table.pageId],
      foreignColumns: [boardPages.organizationId, boardPages.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "board_publication_section_fk",
      columns: [table.organizationId, table.sectionId],
      foreignColumns: [boardNodes.organizationId, boardNodes.id],
    }).onDelete("cascade"),
    index("board_publication_organization_board_idx").on(table.organizationId, table.boardId),
    index("board_publication_organization_page_idx").on(table.organizationId, table.pageId),
    index("board_publication_organization_section_idx").on(table.organizationId, table.sectionId),
    index("board_publication_created_by_user_idx").on(table.createdByUserId),
  ],
);
