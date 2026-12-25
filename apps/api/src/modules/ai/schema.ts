import type { AiProposalValue } from "@app/types";
import {
  AI_CAPABILITIES,
  AI_FAILURES,
  AI_OUTCOMES,
  AI_PROPOSAL_STATUS,
  AI_REFUSALS,
  AI_RUN_STATUS,
  AI_UNITS,
  AI_VENDORS,
} from "@app/types/modules/ai/enums";
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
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

export const aiCapability = pgEnum("ai_capability", AI_CAPABILITIES);
export const aiUnit = pgEnum("ai_unit", AI_UNITS);
export const aiOutcome = pgEnum("ai_outcome", AI_OUTCOMES);
export const aiRefusal = pgEnum("ai_refusal", AI_REFUSALS);
export const aiFailure = pgEnum("ai_failure", AI_FAILURES);
export const aiVendor = pgEnum("ai_vendor", AI_VENDORS);
export const aiProposalStatus = pgEnum("ai_proposal_status", AI_PROPOSAL_STATUS);
export const aiRunStatus = pgEnum("ai_run_status", AI_RUN_STATUS);

/** Millionths of the currency, as an integer, so no float sums the ledger. */
const micros = (name: string) => bigint(name, { mode: "number" });

/**
 * Shared by the ledger and the reservations, so an action never settled still reaches the ledger
 * with them. A function, since a column builder belongs to one table.
 */
const actionColumns = () => ({
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  /** Kept when the person leaves, since the cost is the organization's. */
  actorUserId: uuid("actor_user_id").references(() => user.id, { onDelete: "set null" }),
  job: text("job"),
  /** `text`, not an enum, since a removed task stays in the history. */
  task: text("task").notNull(),
  capability: aiCapability("capability").notNull(),
  vendor: aiVendor("vendor"),
  host: text("host"),
  modelAsked: text("model_asked"),
  policyVersion: integer("policy_version").notNull(),
  promptVersion: integer("prompt_version").notNull(),
  unit: aiUnit("unit").notNull(),
  currency: text("currency").notNull(),
  /** `null` for an action that cost nothing. */
  priceVersion: text("price_version"),
  /** Ties the action to its log lines. */
  traceId: text("trace_id"),
  /** The job's run and attempt, so a settlement recorded twice is one row. */
  idempotencyKey: text("idempotency_key").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * The ledger: one row per AI action, never updated or deleted except with its organization
 * (`grantApplication()` revokes both). The CHECKs tie each outcome to the columns it fills.
 *
 * It holds nothing the model read or wrote. `output_hash` tells two answers apart without either.
 */
export const aiActions = pgTable(
  "ai_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...actionColumns(),
    modelAnswered: text("model_answered"),
    outcome: aiOutcome("outcome").notNull(),
    refusal: aiRefusal("refusal"),
    failure: aiFailure("failure"),
    declined: text("declined"),
    unitsIn: bigint("units_in", { mode: "number" }).notNull().default(0),
    unitsOut: bigint("units_out", { mode: "number" }).notNull().default(0),
    costMicros: micros("cost_micros").notNull().default(0),
    latencyMs: integer("latency_ms"),
    outputHash: text("output_hash"),
  },
  (table) => [
    // Every reservation sums the organization's month.
    index("ai_actions_organization_created_at_idx").on(table.organizationId, table.createdAt),
    index("ai_actions_actor_user_id_idx").on(table.actorUserId),
    // Compared as text, since the enum was made in the same migration.
    check(
      "ai_actions_outcome_columns",
      sql`coalesce((${table.outcome}::text = 'answered' and ${table.refusal} is null and ${table.failure} is null and ${table.declined} is null and ${table.vendor} is not null and ${table.modelAnswered} is not null)
        or (${table.outcome}::text = 'declined' and ${table.refusal} is null and ${table.failure} is null and ${table.declined} is not null and ${table.vendor} is not null)
        or (${table.outcome}::text = 'refused' and ${table.refusal} is not null and ${table.failure} is null and ${table.declined} is null and ${table.unitsIn} = 0 and ${table.unitsOut} = 0 and ${table.costMicros} = 0 and ${table.latencyMs} is null)
        or (${table.outcome}::text = 'failed' and ${table.failure} is not null and ${table.refusal} is null and ${table.declined} is null and ${table.vendor} is not null), false)`,
    ),
    check(
      "ai_actions_amounts",
      sql`${table.unitsIn} >= 0 and ${table.unitsOut} >= 0 and ${table.costMicros} >= 0 and coalesce(${table.latencyMs} >= 0, true)`,
    ),
    check("ai_actions_priced", sql`${table.costMicros} = 0 or ${table.priceVersion} is not null`),
    check("ai_actions_currency", sql`${table.currency} ~ '^[A-Z]{3}$'`),
  ],
);

/**
 * The cost reserved before the vendor is called, committed first. One never settled is recorded by
 * the cleanup as failed at the reserved cost, since the vendor may have billed it.
 */
export const aiReservations = pgTable(
  "ai_reservations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...actionColumns(),
    amountMicros: micros("amount_micros").notNull(),
    /** Kept so a long run settles at these rates even if a later release repriced the model. */
    inMicrosPerMillion: bigint("in_micros_per_million", { mode: "number" }),
    outMicrosPerMillion: bigint("out_micros_per_million", { mode: "number" }),
    /** By the database's clock (`db/age.ts`). */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("ai_reservations_organization_expires_at_idx").on(table.organizationId, table.expiresAt),
    index("ai_reservations_expires_at_idx").on(table.expiresAt),
    index("ai_reservations_actor_user_id_idx").on(table.actorUserId),
    check("ai_reservations_amount", sql`${table.amountMicros} >= 0`),
    check(
      "ai_reservations_rates",
      sql`(${table.inMicrosPerMillion} is null) = (${table.priceVersion} is null) and (${table.outMicrosPerMillion} is null) = (${table.priceVersion} is null) and coalesce(${table.inMicrosPerMillion} >= 0 and ${table.outMicrosPerMillion} >= 0, true)`,
    ),
    check("ai_reservations_currency", sql`${table.currency} ~ '^[A-Z]{3}$'`),
  ],
);

/**
 * Every reservation locks this row, so two calls that together pass the month cannot both pass.
 * With no limit set, `AI_POLICY.monthlyBudgetMicros` applies.
 */
export const aiBudgets = pgTable(
  "ai_budgets",
  {
    organizationId: uuid("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** `null` for the policy's default. */
    monthlyLimitMicros: micros("monthly_limit_micros"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [check("ai_budgets_limit", sql`coalesce(${table.monthlyLimitMicros} >= 0, true)`)],
);

/**
 * The subject is a `(subject_type, subject_id)` pair no foreign key can hold, so `deleteSubject()`
 * discards proposals with their row. The partial unique index allows one in flight per subject and task.
 */
export const aiProposals = pgTable(
  "ai_proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** `text`, not an enum, since a removed task stays in the history. */
    task: text("task").notNull(),
    /** One of `AUDIT_TARGET_TYPES`. */
    subjectType: text("subject_type").notNull(),
    subjectId: uuid("subject_id").notNull(),
    /** The revision the model read. An acceptance is held to it. */
    subjectRevision: integer("subject_revision"),
    requestedBy: uuid("requested_by").references(() => user.id, { onDelete: "set null" }),
    status: aiProposalStatus("status").default("requested").notNull(),
    /** The acceptance is measured by these versions. */
    promptVersion: integer("prompt_version"),
    policyVersion: integer("policy_version"),
    /** `ai_actions.idempotency_key` of the action that proposed it. */
    actionKey: text("action_key"),
    values: jsonb("values").$type<AiProposalValue[]>(),
    reason: text("reason"),
    appliedFields: text("applied_fields").array(),
    decidedBy: uuid("decided_by").references(() => user.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    position: bigint("position", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
  },
  (table) => [
    index("ai_proposals_subject_created_at_idx").on(
      table.organizationId,
      table.subjectType,
      table.subjectId,
      table.createdAt,
      table.position,
    ),
    index("ai_proposals_organization_task_idx").on(
      table.organizationId,
      table.task,
      table.promptVersion,
    ),
    index("ai_proposals_created_at_idx").on(table.createdAt),
    index("ai_proposals_requested_by_idx").on(table.requestedBy),
    index("ai_proposals_decided_by_idx").on(table.decidedBy),
    // Compared as the enum, since an index predicate must be immutable and a text cast is not.
    uniqueIndex("ai_proposals_in_flight_idx")
      .on(table.subjectType, table.subjectId, table.task)
      .where(sql`${table.status} = 'requested'`),
    check(
      "ai_proposals_subject_revision",
      sql`${table.status}::text in ('requested', 'failed') or ${table.subjectRevision} is not null`,
    ),
    check(
      "ai_proposals_status_columns",
      sql`coalesce((${table.status}::text = 'requested' and ${table.values} is null and ${table.reason} is null and ${table.decidedAt} is null)
        or (${table.status}::text = 'proposed' and ${table.values} is not null and ${table.promptVersion} is not null and ${table.reason} is null and ${table.decidedAt} is null)
        or (${table.status}::text in ('declined', 'refused', 'failed') and ${table.reason} is not null and ${table.values} is null and ${table.decidedAt} is null)
        or (${table.status}::text in ('accepted', 'edited') and ${table.values} is not null and ${table.appliedFields} is not null and ${table.decidedAt} is not null)
        or (${table.status}::text = 'rejected' and ${table.values} is not null and ${table.appliedFields} is null and ${table.decidedAt} is not null), false)`,
    ),
  ],
);

/**
 * Written with its reservation, before the vendor is asked. The unique index allows one per task and
 * subject, so a retried start finds it and never asks the vendor again (`./runs.ts`).
 */
export const aiRuns = pgTable(
  "ai_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    task: text("task").notNull(),
    /** For example, the transcription's id. */
    subjectId: uuid("subject_id").notNull(),
    vendor: aiVendor("vendor").notNull(),
    /** Its key checks the run. */
    endpoint: text("endpoint").notNull(),
    model: text("model").notNull(),
    status: aiRunStatus("status").default("submitting").notNull(),
    vendorJobId: text("vendor_job_id"),
    /** Shared with its action and its reservation. */
    idempotencyKey: text("idempotency_key").notNull().unique(),
    /** The line's `runDeadlineMs`, in seconds. */
    runSeconds: integer("run_seconds").notNull(),
    /** By the database's clock. The start's deadline while submitting, then `created_at + run_seconds`. */
    deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
    /** By the database's clock (`db/age.ts`). */
    nextCheckAt: timestamp("next_check_at", { withTimezone: true }).notNull(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    /** `null` while the vendor may keep a copy, so the poller retries the discard. */
    discardedAt: timestamp("discarded_at", { withTimezone: true }),
    /** The discard is asked for 30 days from then. */
    settledAt: timestamp("settled_at", { withTimezone: true }),
    /** Set past the vendor's own retention, and logged as an error. */
    discardAbandonedAt: timestamp("discard_abandoned_at", { withTimezone: true }),
    /** Spaces the next check. */
    checks: integer("checks").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("ai_runs_task_subject_idx").on(table.task, table.subjectId),
    index("ai_runs_organization_created_at_idx").on(table.organizationId, table.createdAt),
    // The poller's scan.
    index("ai_runs_running_next_check_at_idx")
      .on(table.nextCheckAt)
      .where(sql`${table.status} = 'running'`),
    index("ai_runs_submitting_deadline_at_idx")
      .on(table.deadlineAt)
      .where(sql`${table.status} = 'submitting'`),
    // The discards still due.
    index("ai_runs_discard_due_idx")
      .on(table.settledAt)
      .where(
        sql`${table.status} = 'settled' and ${table.vendorJobId} is not null and ${table.discardedAt} is null and ${table.discardAbandonedAt} is null`,
      ),
    index("ai_runs_settled_at_idx").on(table.settledAt).where(sql`${table.status} = 'settled'`),
    check(
      "ai_runs_status_columns",
      sql`${table.status}::text <> 'running' or ${table.vendorJobId} is not null`,
    ),
    check(
      "ai_runs_deadline",
      sql`case ${table.status}::text
        when 'submitting' then ${table.deadlineAt} <= ${table.createdAt} + make_interval(secs => ${table.runSeconds})
        when 'running' then ${table.deadlineAt} = ${table.createdAt} + make_interval(secs => ${table.runSeconds})
        else true end`,
    ),
    check(
      "ai_runs_settled",
      sql`(${table.status}::text = 'settled') = (${table.settledAt} is not null)
        and (${table.discardedAt} is null or ${table.status}::text = 'settled')
        and (${table.discardedAt} is null or ${table.discardAbandonedAt} is null)`,
    ),
    check("ai_runs_checks", sql`${table.checks} >= 0 and ${table.runSeconds} > 0`),
  ],
);
