import type { MixedFrom, ProposalDifference } from "@app/types/modules/proposals/dto";
import { PROPOSAL_STATES } from "@app/types/modules/proposals/enums";
import type { ElementNameDTO } from "@app/types/modules/screens/dto";
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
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
import { screens } from "../screens/schema";
import type { ObjectKey } from "../storage";
import { storedObjects } from "../storage/schema";

export const proposalState = pgEnum("proposal_state", PROPOSAL_STATES);

const tenant = () =>
  uuid("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });

/**
 * A proposal behind a screen or a section (`docs/decisions/0035`), kept as what it changes. It has
 * no archive state of its own: it reads its screens', and goes with them.
 */
export const proposals = pgTable(
  "proposal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenant(),
    boardId: uuid("board_id").notNull(),
    screenId: uuid("screen_id"),
    /** By its id alone: a version restored writes a board's sections again under theirs. */
    sectionId: uuid("section_id"),
    letter: text("letter").notNull(),
    name: text("name").notNull(),
    note: text("note").notNull(),
    difference: jsonb("difference").$type<ProposalDifference>().notNull(),
    /** What `difference` weighs, in the organization's bound. */
    sizeBytes: integer("size_bytes").notNull(),
    /** The proposals it was mixed from (PRP-18), as they were then. */
    mixedFrom: jsonb("mixed_from").$type<MixedFrom[]>(),
    state: proposalState("state").notNull().default("open"),
    authorUserId: uuid("author_user_id").references(() => user.id, { onDelete: "set null" }),
    authorAgentLinkId: uuid("author_agent_link_id"),
    /** Null while it is open: what a person decided, and the agent that handed it on for them. */
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedByUserId: uuid("decided_by_user_id").references(() => user.id, { onDelete: "set null" }),
    decidedThroughAgentLinkId: uuid("decided_through_agent_link_id"),
    decisionReason: text("decision_reason"),
    /** The person's words, as the agent that handed the decision on gives them. */
    decisionSaid: text("decision_said"),
    revision: integer("revision").notNull().default(1),
    /** Raised as it is written again alone: which writing a client gave their opinion of. */
    writing: integer("writing").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("proposal_organization_id_id_idx").on(table.organizationId, table.id),
    foreignKey({
      name: "proposal_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "proposal_screen_fk",
      columns: [table.organizationId, table.screenId],
      foreignColumns: [screens.organizationId, screens.id],
    }).onDelete("cascade"),
    index("proposal_organization_board_idx").on(table.organizationId, table.boardId),
    uniqueIndex("proposal_screen_letter_idx").on(
      table.organizationId,
      table.screenId,
      table.letter,
    ),
    uniqueIndex("proposal_section_letter_idx").on(
      table.organizationId,
      table.sectionId,
      table.letter,
    ),
    index("proposal_author_idx").on(table.authorUserId),
    index("proposal_decided_by_idx").on(table.decidedByUserId),
    check("proposal_decided", sql`(${table.state} = 'open') = (${table.decidedAt} is null)`),
    check("proposal_target", sql`(${table.screenId} is null) <> (${table.sectionId} is null)`),
  ],
);

/**
 * What a proposal does to one screen: the file it was written against, its own if it brings one, and
 * while it is kept, what the screen was before.
 */
export const proposalScreens = pgTable(
  "proposal_screen",
  {
    organizationId: tenant(),
    proposalId: uuid("proposal_id").notNull(),
    screenId: uuid("screen_id").notNull(),
    baseKey: text("base_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" })
      .notNull(),
    baseSha256: text("base_sha256").notNull(),
    baseBytes: bigint("base_bytes", { mode: "number" }).notNull(),
    /** The whole file it puts in the screen's place. */
    fileKey: text("file_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" }),
    fileBytes: bigint("file_bytes", { mode: "number" }).notNull().default(0),
    /** The screen's file once this proposal was kept: still its own, it is given back what it was. */
    keptSha256: text("kept_sha256"),
    beforeKey: text("before_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" }),
    /** The SHA-256s that file goes by, its ids apart. */
    beforeVersions: jsonb("before_versions").$type<string[]>(),
    beforeBytes: bigint("before_bytes", { mode: "number" }),
    /** The elements it names, as they were: said once the screen holds one no more. */
    elements: jsonb("elements").$type<(ElementNameDTO & { id: string })[]>().notNull(),
    /** What the screen shows so, drawn once an agent looks at it (PRP-15), and what of. */
    imageKey: text("image_key")
      .$type<ObjectKey>()
      .references(() => storedObjects.key, { onDelete: "restrict" }),
    imageOf: text("image_of"),
    imageWidth: integer("image_width"),
    imageDrawnAt: timestamp("image_drawn_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.proposalId, table.screenId] }),
    foreignKey({
      name: "proposal_screen_proposal_fk",
      columns: [table.organizationId, table.proposalId],
      foreignColumns: [proposals.organizationId, proposals.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "proposal_screen_screen_fk",
      columns: [table.organizationId, table.screenId],
      foreignColumns: [screens.organizationId, screens.id],
    }).onDelete("cascade"),
    index("proposal_screen_proposal_idx").on(table.organizationId, table.proposalId),
    index("proposal_screen_screen_idx").on(table.organizationId, table.screenId),
    index("proposal_screen_base_key_idx").on(table.baseKey),
    index("proposal_screen_file_key_idx").on(table.fileKey),
    index("proposal_screen_before_key_idx").on(table.beforeKey),
    index("proposal_screen_image_key_idx").on(table.imageKey),
    check(
      "proposal_screen_kept",
      sql`(${table.keptSha256} is null) = (${table.beforeKey} is null)`,
    ),
  ],
);

/**
 * A client's link to some places of a board (PRP-19): its token is kept as its SHA-256, and it opens
 * until it expires or is taken back. Closed, its row stays while it signs what was said (`maintenance.ts`).
 */
export const proposalLinks = pgTable(
  "proposal_link",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenant(),
    boardId: uuid("board_id").notNull(),
    name: text("name").notNull(),
    /** The screens and sections whose proposals it shows. */
    places: jsonb("places").$type<string[]>().notNull(),
    tokenHash: text("token_hash").notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("proposal_link_organization_id_id_idx").on(table.organizationId, table.id),
    uniqueIndex("proposal_link_token_hash_idx").on(table.tokenHash),
    foreignKey({
      name: "proposal_link_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("proposal_link_board_idx").on(table.organizationId, table.boardId),
    index("proposal_link_created_by_idx").on(table.createdByUserId),
    index("proposal_link_expires_at_idx").on(table.expiresAt),
  ],
);

/** What a client said of a place, once: the proposal they prefer there and why (PRP-20). */
export const proposalOpinions = pgTable(
  "proposal_opinion",
  {
    organizationId: tenant(),
    linkId: uuid("link_id").notNull(),
    /** The screen or the section, as the link names it. */
    place: uuid("place").notNull(),
    proposalId: uuid("proposal_id").notNull(),
    words: text("words").notNull(),
    /** What the proposal showed as they looked at it (`shownVersion`). */
    version: text("version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.linkId, table.place] }),
    foreignKey({
      name: "proposal_opinion_link_fk",
      columns: [table.organizationId, table.linkId],
      foreignColumns: [proposalLinks.organizationId, proposalLinks.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "proposal_opinion_proposal_fk",
      columns: [table.organizationId, table.proposalId],
      foreignColumns: [proposals.organizationId, proposals.id],
    }).onDelete("cascade"),
    index("proposal_opinion_link_idx").on(table.organizationId, table.linkId),
    index("proposal_opinion_proposal_idx").on(table.organizationId, table.proposalId),
  ],
);
