import {
  AUDIT_ACTOR_KINDS,
  AUDIT_JOBS,
  type AuditAction,
  type AuditJob,
  type AuditMetadata,
  type AuditTargetType,
} from "@app/types";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const auditActorKind = pgEnum("audit_actor_kind", AUDIT_ACTOR_KINDS);

import { organization, user } from "../../db/schema/auth";

/**
 * Only events inside an organization. Sign-ins live on `session`, and
 * platform actions go through `modules/auth/platform-events.ts`. `action` is
 * `text`, not an enum, for the reason in `packages/types/src/audit.ts`.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** A person or an operator fills `actorId` and `actorLabel`, a job fills `actorJob`. */
    actorKind: auditActorKind("actor_kind"),
    /**
     * `set null`, not `cascade`, which would delete the organization's history
     * with a member's account. `actorLabel` keeps the entry readable.
     */
    actorId: uuid("actor_id").references(() => user.id, { onDelete: "set null" }),
    /** Who they were when they acted. Nulled only on an erasure request. */
    actorLabel: text("actor_label"),
    actorJob: text("actor_job").$type<AuditJob>(),
    /** An agent's entry: the link that acted as `actorId`; `agents` sits above this module. */
    actorAgentLinkId: uuid("actor_agent_link_id"),
    /** Without it, an impersonated action would read as the person's own. */
    impersonatedBy: uuid("impersonated_by").references(() => user.id, { onDelete: "set null" }),
    /** Survives the operator's deletion, which nulls `impersonatedBy`. */
    impersonated: boolean("impersonated").default(false).notNull(),
    action: text("action").$type<AuditAction>().notNull(),
    targetType: text("target_type").$type<AuditTargetType>().notNull(),
    targetId: uuid("target_id"),
    /** No default, so a writer with nothing to record passes `{}` explicitly. */
    metadata: jsonb("metadata").$type<AuditMetadata>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    /** Breaks ties in `created_at`, since one transaction's entries share `now()`. */
    position: bigint("position", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
  },
  (table) => [
    // `coalesce(…, false)` because a check passes on null, which
    // `actor_kind = 'job'` yields for an entry with no actor.
    check(
      "audit_log_actor_columns",
      sql`coalesce((${table.actorKind} is null and ${table.actorId} is null and ${table.actorLabel} is null and ${table.actorJob} is null and ${table.impersonatedBy} is null)
        or (${table.actorKind} = 'job' and ${table.actorJob} is not null and ${table.actorId} is null and ${table.actorLabel} is null and ${table.impersonatedBy} is null and ${table.actorAgentLinkId} is null)
        or (${table.actorKind} in ('person', 'operator') and ${table.actorJob} is null and ${table.actorAgentLinkId} is null)
        or (${table.actorKind} = 'agent' and ${table.actorJob} is null and ${table.actorAgentLinkId} is not null and ${table.impersonatedBy} is null), false)`,
    ),
    // A check, not an enum: a migration can replace a check but never remove an enum value.
    check(
      "audit_log_actor_job_known",
      sql`${table.actorJob} in (${sql.raw(AUDIT_JOBS.map((job) => `'${job}'`).join(", "))})`,
    ),
    index("audit_log_organization_created_at_idx").on(
      table.organizationId,
      table.createdAt,
      table.position,
    ),
    index("audit_log_actor_id_idx").on(table.actorId),
    // Serves the `set null` on an operator's deletion. Partial, since most entries have none.
    index("audit_log_impersonated_by_idx")
      .on(table.impersonatedBy)
      .where(sql`${table.impersonatedBy} is not null`),
    // The purge filters on time across tenants, which the composite cannot serve.
    index("audit_log_created_at_idx").on(table.createdAt),
    // Without it, the erasure scrub scans the whole table under the 30 s statement timeout.
    index("audit_log_metadata_email_idx").on(sql`(${table.metadata} ->> 'email')`),
  ],
);
