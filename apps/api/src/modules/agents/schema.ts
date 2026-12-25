import { AGENT_CAPABILITIES, AGENT_LINK_KINDS } from "@app/types/modules/agents/enums";
import {
  boolean,
  foreignKey,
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
import { boards } from "../boards/schema";
import { projects } from "../projects/schema";

export const agentLinkKindEnum = pgEnum("agent_link_kind", AGENT_LINK_KINDS);
export const agentCapabilityEnum = pgEnum("agent_capability", AGENT_CAPABILITIES);

/**
 * A person's agent, linked by a token whose SHA-256 alone is kept.
 * It acts as its person, narrowed by its scope and its capabilities; withdrawn, `revoked_at` is set
 * and the row kept, so the audit's entries still name it.
 */
export const agentLinks = pgTable(
  "agent_link",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** The person's own data: it goes with their account. */
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /**
     * The membership it was made under. A member removed then invited again holds a new id, so
     * the door refuses a link whose id is null or not the person's current one: an id compared,
     * never two clocks.
     */
    memberId: uuid("member_id").references(() => member.id, { onDelete: "set null" }),
    kind: agentLinkKindEnum("kind").notNull(),
    name: text("name").notNull(),
    /** The hex SHA-256 of the token, which holds 256 random bits: the door's lookup. */
    secretHash: text("secret_hash").notNull(),
    capabilities: agentCapabilityEnum("capabilities").array().notNull(),
    /**
     * Opened on everything its person reaches in the organization, what is made later included
     * (AGT-10): it then holds no scope entry. Never inferred from an empty scope, which a link
     * whose projects were all deleted has too.
     */
    whole: boolean("whole").default(false).notNull(),
    /** Written at most once a minute, outside `revision`, so use never breaks an `If-Match`. */
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    revision: integer("revision").default(1).notNull(),
  },
  (table) => [
    uniqueIndex("agent_link_secret_hash_key").on(table.secretHash),
    // What a scope entry's composite key names.
    uniqueIndex("agent_link_organization_id_id_idx").on(table.organizationId, table.id),
    // The settings' list and the bound on a person's live links.
    index("agent_link_organization_user_revoked_idx").on(
      table.organizationId,
      table.userId,
      table.revokedAt,
    ),
    index("agent_link_user_id_idx").on(table.userId),
    index("agent_link_member_id_idx").on(table.memberId),
  ],
);

/**
 * A project or a board one link is opened on (AGT-10): a board's entry names its project too, which
 * the board's answers name (seen, never opened). A project or a
 * board purged takes its entries with it; nothing is stored when the person's access narrows (AGT-07).
 */
export const agentLinkScope = pgTable(
  "agent_link_scope",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    agentLinkId: uuid("agent_link_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** `null` for the whole project. */
    boardId: uuid("board_id"),
  },
  (table) => [
    foreignKey({
      name: "agent_link_scope_link_fk",
      columns: [table.organizationId, table.agentLinkId],
      foreignColumns: [agentLinks.organizationId, agentLinks.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_link_scope_project_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_link_scope_board_fk",
      columns: [table.organizationId, table.boardId],
      foreignColumns: [boards.organizationId, boards.id],
    }).onDelete("cascade"),
    index("agent_link_scope_organization_link_idx").on(table.organizationId, table.agentLinkId),
    index("agent_link_scope_organization_project_idx").on(table.organizationId, table.projectId),
    index("agent_link_scope_organization_board_idx").on(table.organizationId, table.boardId),
  ],
);

/**
 * A connector's code waiting to be exchanged for its link's token (AGT-03): the link its person
 * made as they agreed, and what the exchange must name again, the client that asked, where it is
 * sent back and its PKCE challenge. Neither the code nor the token is kept: the code is found by
 * its SHA-256, and the token is the API's MAC of the code, computed at the exchange. Taken once,
 * exchanged or not; one nobody exchanged in time is swept, its link withdrawn with it.
 */
export const agentGrants = pgTable(
  "agent_grant",
  {
    /** The hex SHA-256 of the code, which holds 256 random bits: the exchange's lookup. */
    codeHash: text("code_hash").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    agentLinkId: uuid("agent_link_id").notNull(),
    /** The hex SHA-256 of the client id that asked: the exchange names the same client. */
    clientHash: text("client_hash").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: "agent_grant_link_fk",
      columns: [table.organizationId, table.agentLinkId],
      foreignColumns: [agentLinks.organizationId, agentLinks.id],
    }).onDelete("cascade"),
    index("agent_grant_organization_link_idx").on(table.organizationId, table.agentLinkId),
    index("agent_grant_expires_idx").on(table.expiresAt),
  ],
);
