import { index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organization, user } from "../../db/schema/auth";

/** Unlike a module's
 * table, it references both the person and the organization, so deleting
 * either deletes the key and the answer it keeps.
 */
export const idempotencyKey = pgTable(
  "idempotency_key",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** `null` for a route outside an organization. */
    organizationId: uuid("organization_id").references(() => organization.id, {
      onDelete: "cascade",
    }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** For example `POST /api/v1/invoices`. */
    operation: text("operation").notNull(),
    /**
     * The agent link that sent it, `null` for its person: a link and its person never share a key,
     * since a replay is answered before the link's scope is checked.
     */
    agentLinkId: uuid("agent_link_id"),
    key: text("key").notNull(),
    /** The same key with a different request is refused 422. */
    fingerprint: text("fingerprint").notNull(),
    /** 102 while in flight. */
    status: integer("status").notNull(),
    /** Fields shown once are nulled. Empty while in flight. */
    response: jsonb("response").$type<unknown>().notNull(),
    /** Only `REPLAYED_HEADERS`. `null` while in flight. */
    headers: jsonb("headers").$type<Record<string, string>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    /** The end of the retention, or of the in-flight time while the request works. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    // Nulls not distinct, so routes outside an organization share one scope.
    unique("idempotency_key_scope_key")
      .on(table.organizationId, table.userId, table.agentLinkId, table.operation, table.key)
      .nullsNotDistinct(),
    index("idempotency_key_user_id_idx").on(table.userId),
    index("idempotency_key_expires_at_idx").on(table.expiresAt),
  ],
);
