import type { BoardHeld } from "@app/types/modules/boards/dto";
import type { ScreenFaultDTO, ScreenWarningDTO } from "@app/types/modules/screens/dto";
import {
  EXPORT_FAILURES,
  EXPORT_KINDS,
  EXPORT_STATUS,
  type ImageFailure,
} from "@app/types/modules/screens/enums";
import type { CreateExportInput } from "@app/types/modules/screens/inputs";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  doublePrecision,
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
import { boardNodes, boardPages, boards } from "../boards/schema";
import { projects } from "../projects/schema";
import type { ObjectKey } from "../storage";
import { storedObjects } from "../storage/schema";
import type { Loads } from "./html";
import type { FileIds } from "./ids";
import type { SheetScreen } from "./sheet";

export const exportKindEnum = pgEnum("screen_export_kind", EXPORT_KINDS);
export const exportStatusEnum = pgEnum("screen_export_status", EXPORT_STATUS);
export const exportFailureEnum = pgEnum("screen_export_failure", EXPORT_FAILURES);

/**
 * What the file loads of its project, read at its write. Null, or of another file than the row's (a
 * release that knows nothing of it rewrote the row): not known, and never taken for "nothing".
 */
const loads = () => jsonb("loads").$type<Loads>();

/**
 * A drawing that failed: the content and the width it was of, so any write after it makes it void.
 * `settled` once no attempt is left.
 */
export interface DrawingFailure {
  revision: number;
  w: number;
  reason: ImageFailure;
  settled: boolean;
}

const tenant = () =>
  uuid("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });

/**
 * A screen: one HTML file of a board, placed on one of its pages (Screens). Its
 * bytes are in the store; its image from afar is drawn after each write (`drawScreenImage`).
 */
export const screens = pgTable(
  "screen",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenant(),
    boardId: uuid("board_id").notNull(),
    pageId: uuid("page_id").notNull(),
    /** The zone or section holding it; `null` on the page itself (BRD-04). */
    parentNodeId: uuid("parent_node_id"),
    /** Its groups, lock and layer (BRD-52), null with none. */
    held: jsonb("held").$type<BoardHeld>(),
    title: text("title").notNull(),
    /** Its file's name, unique in the board (`SCREEN_PATH_PATTERN`). */
    path: text("path").notNull(),
    fileKey: text("file_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    fileSha256: text("file_sha256").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    /** What its origin will refuse to load, recorded at its write, as data (`ScreenWarningDTO`). */
    warnings: jsonb("warnings").$type<ScreenWarningDTO[]>().default([]).notNull(),
    /** The parts it includes (`parts/<name>.html`), so a part's write finds its screens. */
    parts: jsonb("parts").$type<string[]>().default([]).notNull(),
    loads: loads(),
    /** The ids its file holds (`docs/decisions/0033`), read at its write; void of another file, as `loads`. */
    fileIds: jsonb("file_ids").$type<FileIds>(),
    /** Its image from afar, 640 wide, and 1280 wide: the last drawn, kept while a newer write is. */
    imageKey: text("image_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" }),
    imageLargeKey: text("image_large_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" }),
    /** Its thumbnail, `thumbWidth` wide, drawn with them; null on a screen drawn before it existed. */
    imageThumbKey: text("image_thumb_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" }),
    /**
     * Its sharp image, twice its width, for a screen too wide for the large one (`sharpScale`); null
     * where it needs none. Made or not once a drawing, `image_sharp_at` its time, as `clip_at`: one
     * recorded by a release that knows nothing of it leaves another drawing's, shown by none.
     */
    imageSharpKey: text("image_sharp_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" }),
    imageSharpAt: timestamp("image_sharp_at", { withTimezone: true }),
    imageDrawnAt: timestamp("image_drawn_at", { withTimezone: true }),
    /**
     * The drawing whose images are stored as lossless WebPs, by its time: they are while it equals
     * `image_drawn_at`, and PNGs otherwise. Named by the drawing, not a flag, so a release that
     * writes PNGs and knows nothing of this column (the one before, under a rolling deploy or a
     * rollback) leaves it behind as it records its own drawing, and its PNGs are
     * never called WebPs. Those are encoded again by the board's picture job (`encodeBoardImages`).
     */
    imageWebpAt: timestamp("image_webp_at", { withTimezone: true }),
    /**
     * What goes on moving in its first viewport, a silent loop (PRO-13), and its bytes; null where
     * nothing does. Looked for once a drawing, `clip_at` its time, as `image_webp_at`: another
     * drawing's loop is shown by none.
     */
    clipKey: text("clip_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" }),
    clipBytes: integer("clip_bytes"),
    clipAt: timestamp("clip_at", { withTimezone: true }),
    /**
     * Its file's revision, raised by a write or by a part it includes; `revision` moves with its place
     * and title too, which its image does not show.
     */
    contentRevision: integer("content_revision").default(1).notNull(),
    /** The content revision its image shows: behind `content_revision` while the next is drawn. */
    imageRevision: integer("image_revision"),
    /** The size its image was drawn at: another size is drawn again, never stretched. */
    imageW: doublePrecision("image_w"),
    imageH: doublePrecision("image_h"),
    imageFailure: jsonb("image_failure").$type<DrawingFailure>(),
    /**
     * The drawing job that holds the screen while it draws it, and until when: a job meeting the hold
     * leaves the screen to it, and the holder draws again what was written meanwhile, so a burst of
     * writes draws each screen once at a time, never several at once.
     */
    imageClaimedBy: uuid("image_claimed_by"),
    imageClaimedUntil: timestamp("image_claimed_until", { withTimezone: true }),
    x: doublePrecision("x").notNull(),
    y: doublePrecision("y").notNull(),
    w: doublePrecision("w").notNull(),
    /** Its content's height, measured by its drawing, never under `frameH` nor past `maxSize`. */
    h: doublePrecision("h").notNull(),
    /** The device frame its writer gave: the floor of `h`, the viewport it is measured and played in. */
    frameH: doublePrecision("frame_h").default(844).notNull(),
    /**
     * Its last drawing found it sized by its viewport: drawn at its device's height in one capture,
     * its still shown close up on the board instead of its live page, which would grow as one zooms.
     */
    viewportSized: boolean("viewport_sized").default(false).notNull(),
    /**
     * The screen its page's prototype starts at (PRO-12): one a page at most, chosen under the page's
     * lock. One in the archives keeps it, and starts nothing until it is back.
     */
    starts: boolean("starts").default(false).notNull(),
    /** What its last drawing found it cannot show whole; `warnings` stays its write's. */
    drawnWarnings: jsonb("drawn_warnings").$type<ScreenWarningDTO[]>().default([]).notNull(),
    /** What it found that does not hold in the page (BRD-66). */
    drawnFaults: jsonb("drawn_faults").$type<ScreenFaultDTO[]>().default([]).notNull(),
    /** The agent link that wrote it last, `null` for a person. */
    writtenByAgentLinkId: uuid("written_by_agent_link_id"),
    writtenAt: timestamp("written_at", { withTimezone: true }).defaultNow().notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /**
     * The subject of the archive entry its page, board, zone, section or project waits under: it
     * leaves the board and the bounds with it, and comes back with it (`./hooks.ts`).
     */
    heldBy: uuid("held_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    revision: integer("revision").default(1).notNull(),
    /**
     * The page revision of the batch that last placed it by hand, or of the write that created it or
     * the restore that brought it back: a change of its place from an older base is set aside
     * (`boards`' `board_node.place_changed_in`). Never the reflow, a drawing, its content or title.
     */
    placeChangedIn: integer("place_changed_in").default(0).notNull(),
  },
  (table) => [
    uniqueIndex("screen_organization_id_id_idx").on(table.organizationId, table.id),
    foreignKey({
      name: "screen_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "screen_page_fk",
      columns: [table.organizationId, table.pageId],
      foreignColumns: [boardPages.organizationId, boardPages.id],
    }).onDelete("cascade"),
    // One shown screen a path; one in the archives, alone or with what holds it, takes none.
    uniqueIndex("screen_board_shown_path_idx")
      .on(table.boardId, table.path)
      .where(sql`${table.archivedAt} is null and ${table.heldBy} is null`),
    index("screen_organization_board_idx").on(table.organizationId, table.boardId),
    index("screen_organization_page_idx").on(table.organizationId, table.pageId),
    index("screen_page_archived_idx").on(table.pageId, table.archivedAt),
    // The bounds: an organization's live screens and their bytes.
    index("screen_organization_archived_idx").on(table.organizationId, table.archivedAt),
    index("screen_organization_parent_idx").on(table.organizationId, table.parentNodeId),
    index("screen_held_by_idx").on(table.heldBy),
    index("screen_file_key_idx").on(table.fileKey),
    index("screen_image_key_idx").on(table.imageKey),
    index("screen_image_large_key_idx").on(table.imageLargeKey),
    index("screen_image_thumb_key_idx").on(table.imageThumbKey),
    index("screen_image_sharp_key_idx").on(table.imageSharpKey),
    index("screen_clip_key_idx").on(table.clipKey),
    check("screen_size", sql`${table.w} > 0 and ${table.h} > 0 and ${table.sizeBytes} >= 0`),
  ],
);

/**
 * What holds a stored file of a screen or a part: the live row's, or a named version's
 * (`holdFiles()`), so a file stays while one names it. One table holds the count, one module the files.
 */
export const screenFileRefs = pgTable(
  "screen_file_ref",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenant(),
    fileKey: text("file_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    /** The live screen's. */
    screenId: uuid("screen_id"),
    /** A version's. */
    versionId: uuid("version_id"),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  },
  (table) => [
    foreignKey({
      name: "screen_file_ref_screen_fk",
      columns: [table.organizationId, table.screenId],
      foreignColumns: [screens.organizationId, screens.id],
    }).onDelete("cascade"),
    index("screen_file_ref_file_key_idx").on(table.fileKey),
    index("screen_file_ref_version_idx").on(table.versionId),
    index("screen_file_ref_organization_screen_idx").on(table.organizationId, table.screenId),
    check(
      "screen_file_ref_holder",
      sql`(${table.screenId} is null) <> (${table.versionId} is null)`,
    ),
  ],
);

/** A part (Parts): a file of the board, never placed, included by its screens. */
export const screenParts = pgTable(
  "screen_part",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenant(),
    boardId: uuid("board_id").notNull(),
    /** `parts/<name>.html`, unique in the board. */
    path: text("path").notNull(),
    fileKey: text("file_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    fileSha256: text("file_sha256").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    loads: loads(),
    writtenByAgentLinkId: uuid("written_by_agent_link_id"),
    writtenAt: timestamp("written_at", { withTimezone: true }).defaultNow().notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /** The archive subject (its board or its project) it waits under, out of the bounds. */
    heldBy: uuid("held_by"),
    revision: integer("revision").default(1).notNull(),
  },
  (table) => [
    uniqueIndex("screen_part_organization_id_id_idx").on(table.organizationId, table.id),
    foreignKey({
      name: "screen_part_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    uniqueIndex("screen_part_board_path_idx").on(table.boardId, table.path),
    index("screen_part_organization_board_idx").on(table.organizationId, table.boardId),
    index("screen_part_organization_archived_idx").on(table.organizationId, table.archivedAt),
    index("screen_part_file_key_idx").on(table.fileKey),
    index("screen_part_held_by_idx").on(table.heldBy),
  ],
);

/** An image placed on a board (BRD-06), named by its key in the object that shows it. */
export const boardFiles = pgTable(
  "board_file",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenant(),
    boardId: uuid("board_id").notNull(),
    fileKey: text("file_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    /** Whether an object ever named it: one sent and never placed counts until the cleanup takes it. */
    placed: boolean("placed").default(false).notNull(),
    /** Null exactly while an object of a live page of its board names it; else since when not. */
    unusedSince: timestamp("unused_since", { withTimezone: true }).defaultNow(),
    /** The archive subject (its board or its project) it waits under, out of the bounds. */
    heldBy: uuid("held_by"),
  },
  (table) => [
    foreignKey({
      name: "board_file_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("board_file_organization_board_idx").on(table.organizationId, table.boardId),
    index("board_file_board_idx").on(table.boardId),
    uniqueIndex("board_file_file_key_idx").on(table.fileKey),
    index("board_file_unused_since_idx").on(table.unusedSince),
    index("board_file_held_by_idx").on(table.heldBy),
  ],
);

/** A board's preview from afar, its first page's layout and its screens' images (PRJ-08). */
export const boardPreviews = pgTable(
  "board_preview",
  {
    boardId: uuid("board_id").primaryKey(),
    organizationId: tenant(),
    imageKey: text("image_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    drawnAt: timestamp("drawn_at", { withTimezone: true }).defaultNow().notNull(),
    /** When a person's browser sent it, `null` for one the worker drew: a capture stands until the board changes after it. */
    capturedAt: timestamp("captured_at", { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "board_preview_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("board_preview_organization_board_idx").on(table.organizationId, table.boardId),
    index("board_preview_image_key_idx").on(table.imageKey),
  ],
);

/**
 * A page's far view: every screen's thumbnail laid out as on the page, in one picture a board reads
 * in place of a thumbnail a screen (`drawPageSheets`). Drawn again once a screen moved or was drawn.
 */
export const pageSheets = pgTable(
  "page_sheet",
  {
    pageId: uuid("page_id").primaryKey(),
    organizationId: tenant(),
    /** Its board, whose signed address alone serves it. */
    boardId: uuid("board_id").notNull(),
    imageKey: text("image_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    /** Each screen it shows, as it stood when drawn: one moved or drawn again since is not read from it. */
    screens: jsonb("screens").$type<SheetScreen[]>().notNull(),
    drawnAt: timestamp("drawn_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "page_sheet_page_fk",
      columns: [table.organizationId, table.pageId],
      foreignColumns: [boardPages.organizationId, boardPages.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "page_sheet_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("page_sheet_organization_page_idx").on(table.organizationId, table.pageId),
    index("page_sheet_organization_board_idx").on(table.organizationId, table.boardId),
    index("page_sheet_image_key_idx").on(table.imageKey),
  ],
);

/**
 * A tile of a page's far view past its one picture (`@app/types`' `far.ts`): the screens that lie
 * on it at its level, drawn again once what it shows changed (`digest`).
 */
export const pageTiles = pgTable(
  "page_tile",
  {
    pageId: uuid("page_id").notNull(),
    level: integer("level").notNull(),
    col: integer("col").notNull(),
    row: integer("row").notNull(),
    organizationId: tenant(),
    /** Its board, whose signed address alone serves it. */
    boardId: uuid("board_id").notNull(),
    imageKey: text("image_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    /** What it was drawn from: its screens' places and drawings (`tilePlans`). */
    digest: text("digest").notNull(),
    drawnAt: timestamp("drawn_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.pageId, table.level, table.col, table.row] }),
    foreignKey({
      name: "page_tile_page_fk",
      columns: [table.organizationId, table.pageId],
      foreignColumns: [boardPages.organizationId, boardPages.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "page_tile_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("page_tile_organization_page_idx").on(table.organizationId, table.pageId),
    index("page_tile_organization_board_idx").on(table.organizationId, table.boardId),
    index("page_tile_image_key_idx").on(table.imageKey),
  ],
);

/** A section's image, its screens' images laid out as on its page; drawn again once they change. */
export const sectionImages = pgTable(
  "section_image",
  {
    nodeId: uuid("node_id").primaryKey(),
    organizationId: tenant(),
    /** Its board, whose signed address alone serves it. */
    boardId: uuid("board_id").notNull(),
    imageKey: text("image_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    /** What it was drawn from: its screens' images and places, so a change draws it again. */
    digest: text("digest").notNull(),
    width: integer("width").notNull(),
    drawnAt: timestamp("drawn_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "section_image_node_fk",
      columns: [table.organizationId, table.nodeId],
      foreignColumns: [boardNodes.organizationId, boardNodes.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "section_image_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("section_image_organization_node_idx").on(table.organizationId, table.nodeId),
    index("section_image_organization_board_idx").on(table.organizationId, table.boardId),
    index("section_image_image_key_idx").on(table.imageKey),
  ],
);

/** A project's variables sheet, which its screens share (Screens). */
export const variablesSheets = pgTable(
  "variables_sheet",
  {
    projectId: uuid("project_id").primaryKey(),
    organizationId: tenant(),
    fileKey: text("file_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    fileSha256: text("file_sha256").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    loads: loads(),
    /** Null for a copy's sheet, or one written before writers were kept: someone else's for any link. */
    writtenByAgentLinkId: uuid("written_by_agent_link_id"),
    /** What the last other writer left, kept as this one's first write replaced it. */
    previousFileKey: text("previous_file_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" }),
    /** The archive subject (its board or its project) it waits under, out of the bounds. */
    heldBy: uuid("held_by"),
    revision: integer("revision").default(1).notNull(),
  },
  (table) => [
    foreignKey({
      name: "variables_sheet_project_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("cascade"),
    index("variables_sheet_organization_project_idx").on(table.organizationId, table.projectId),
    index("variables_sheet_file_key_idx").on(table.fileKey),
    index("variables_sheet_previous_file_key_idx").on(table.previousFileKey),
  ],
);

/** A project's asset: an image or a font its screens load as `assets/<name>`. */
export const screenAssets = pgTable(
  "screen_asset",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenant(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    fileKey: text("file_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    fileSha256: text("file_sha256").notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    writtenAt: timestamp("written_at", { withTimezone: true }).defaultNow().notNull(),
    /** The archive subject (its board or its project) it waits under, out of the bounds. */
    heldBy: uuid("held_by"),
    revision: integer("revision").default(1).notNull(),
  },
  (table) => [
    foreignKey({
      name: "screen_asset_project_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("cascade"),
    uniqueIndex("screen_asset_project_name_idx").on(table.projectId, table.name),
    index("screen_asset_organization_project_idx").on(table.organizationId, table.projectId),
    index("screen_asset_file_key_idx").on(table.fileKey),
  ],
);

/** An export: made by a job, kept 24 hours, its maker's alone (Exports). */
export const screenExports = pgTable(
  "screen_export",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenant(),
    boardId: uuid("board_id").notNull(),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: exportKindEnum("kind").notNull(),
    /** What was asked: the screens', the page's or the section's ids, no text a person wrote. */
    request: jsonb("request").$type<CreateExportInput>().notNull(),
    status: exportStatusEnum("status").default("pending").notNull(),
    /** Why it failed, set with `failed`. */
    failure: exportFailureEnum("failure"),
    fileKey: text("file_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" }),
    mediaType: text("media_type"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    /** Set by the database's clock once ready: the file and its row go then (`./maintenance.ts`). */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revision: integer("revision").default(1).notNull(),
  },
  (table) => [
    foreignKey({
      name: "screen_export_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("screen_export_organization_board_idx").on(table.organizationId, table.boardId),
    index("screen_export_requested_by_idx").on(table.requestedBy),
    index("screen_export_expires_at_idx").on(table.expiresAt),
    index("screen_export_created_at_idx").on(table.createdAt),
    index("screen_export_file_key_idx").on(table.fileKey),
  ],
);

/** A file's own bytes, in the row: a font is tens of kilobytes, read whole and never changed. */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

/**
 * A font file kept from the open families' source (`integrations/fontsource`), by the path a screen
 * asks it at under `fonts/`: a family's sheet, `onest.css`, or a face, `onest/onest-latin-wght-normal.woff2`.
 * Every organization's screens read the same copy, so a family is asked of its source once.
 */
export const mirroredFonts = pgTable("mirrored_font", {
  path: text("path").primaryKey(),
  mediaType: text("media_type").notNull(),
  bytes: bytea("bytes").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
