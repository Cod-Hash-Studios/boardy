import type { AiProposalValue } from "@app/types";
import type { AiProposalFailure, AiProposalStatus } from "@app/types/modules/ai/enums";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { type Age, fromNow, hasPassed, olderThan } from "../../../db/age";
import { byTime } from "../../../db/keyset";
import { one, oneOrNull, rawRows } from "../../../db/returning";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  locked,
  scoped,
  scopedValues,
} from "../../../db/tenant";
import { aiActions, aiBudgets, aiProposals, aiReservations } from "../schema";

export type ActionValues = Omit<
  typeof aiActions.$inferInsert,
  "id" | "createdAt" | "organizationId"
>;

export type ReservationValues = Omit<
  typeof aiReservations.$inferInsert,
  "id" | "createdAt" | "expiresAt" | "organizationId"
>;

/** Once per idempotency key, so an action the cleanup already recorded as abandoned keeps that row. */
export async function insertAction(
  grant: Grant,
  values: ActionValues,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .insert(aiActions)
    .values(scopedValues(grant, values))
    .onConflictDoNothing({ target: aiActions.idempotencyKey });
}

/** Written the first time it is needed, with no limit of its own. */
export async function ensureBudget(grant: Grant, tx: Executor = executor()): Promise<void> {
  await tx
    .insert(aiBudgets)
    .values(scopedValues(grant, {}))
    .onConflictDoNothing({ target: aiBudgets.organizationId });
}

/** Locking it makes each reservation of the organization wait for the one before. */
export async function lockBudget(
  grant: Grant,
  tx: Executor = executor(),
): Promise<{ monthlyLimitMicros: number | null } | null> {
  return oneOrNull(
    locked(
      aiBudgets,
      tx
        .select({ monthlyLimitMicros: aiBudgets.monthlyLimitMicros })
        .from(aiBudgets)
        .where(scoped(aiBudgets, grant))
        .limit(1),
    ),
  );
}

const MONTH_START = sql`date_trunc('month', now(), 'UTC')`;

/** Counts every unsettled reservation, expired ones too, since their call may have been billed. */
export async function committedThisMonth(grant: Grant, tx: Executor = executor()): Promise<number> {
  const [spent] = await tx
    .select({ micros: sql<string>`coalesce(sum(${aiActions.costMicros}), 0)` })
    .from(aiActions)
    .where(scoped(aiActions, grant, sql`${aiActions.createdAt} >= ${MONTH_START}`));
  const [reserved] = await tx
    .select({ micros: sql<string>`coalesce(sum(${aiReservations.amountMicros}), 0)` })
    .from(aiReservations)
    .where(scoped(aiReservations, grant));
  return Number(spent?.micros ?? 0) + Number(reserved?.micros ?? 0);
}

/** Expires by the database's clock. */
export async function insertReservation(
  grant: Grant,
  values: ReservationValues,
  seconds: number,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .insert(aiReservations)
    .values({ ...scopedValues(grant, values), expiresAt: fromNow({ seconds }) });
}

export async function deleteReservation(
  grant: Grant,
  idempotencyKey: string,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .delete(aiReservations)
    .where(scoped(aiReservations, grant, eq(aiReservations.idempotencyKey, idempotencyKey)));
}

declare module "../../../db/tenant" {
  interface CrossTenantReasons {
    "ai-abandoned-actions": {
      kind: "retention";
      why: "db:cleanup records the AI actions whose reservation expired unsettled, in every organization, in the ledger";
    };
    "ai-expired-proposals": {
      kind: "retention";
      why: "db:cleanup deletes the AI proposals kept past their days, in every organization";
    };
    "ai-orphaned-proposals": {
      kind: "retention";
      why: "db:cleanup deletes the AI proposals whose subject's row is gone, in every organization";
    };
  }
  interface GrantReasons {
    "ai-expired-reservation": "an expired reservation, read and locked by the cleanup, names the organization its abandoned action is recorded for";
  }
}

/** Skips rows a concurrent cleanup holds. */
export async function lockExpiredReservations(
  batchSize: number,
  tx: Executor = executor(),
): Promise<(Omit<typeof aiReservations.$inferSelect, "organizationId"> & { grant: Grant })[]> {
  const rows = await locked(
    aiReservations,
    tx
      .select()
      .from(aiReservations)
      .where(crossTenant("ai-abandoned-actions", hasPassed(aiReservations.expiresAt)))
      .orderBy(aiReservations.id)
      .limit(batchSize),
    { skipLocked: true },
  );
  return rows.map(({ organizationId, ...row }) => ({
    ...row,
    grant: grantAccess(organizationId, "ai-expired-reservation"),
  }));
}

/** `createdAt` backdates an abandoned action to when it ran. */
export async function insertActions(
  rows: readonly (ActionValues & { grant: Grant; createdAt?: Date })[],
  tx: Executor = executor(),
): Promise<void> {
  if (rows.length === 0) return;
  await tx
    .insert(aiActions)
    .values(rows.map(({ grant, ...row }) => scopedValues(grant, row)))
    .onConflictDoNothing({ target: aiActions.idempotencyKey });
}

/** The transaction must hold them locked. */
export async function deleteReservationsById(
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<{ id: string }[]> {
  if (ids.length === 0) return [];
  return tx
    .delete(aiReservations)
    .where(crossTenant("ai-abandoned-actions", inArray(aiReservations.id, [...ids])))
    .returning({ id: aiReservations.id });
}

export async function monthlyTotalRows(
  grant: Grant,
  tx: Executor = executor(),
): Promise<{ month: string; currency: string; costMicros: number; actions: number }[]> {
  const rows = rawRows<{ month: string; currency: string; cost: string; actions: string }>(
    await tx.execute(sql`
      select to_char(date_trunc('month', ${aiActions.createdAt}, 'UTC'), 'YYYY-MM') as month,
        ${aiActions.currency} as currency,
        sum(${aiActions.costMicros}) as cost, count(*) as actions
      from ${aiActions}
      where ${scoped(aiActions, grant)}
      group by 1, 2 order by 1 desc, 2`),
  );
  return rows.map((row) => ({
    month: row.month,
    currency: row.currency,
    costMicros: Number(row.cost),
    actions: Number(row.actions),
  }));
}

export type ProposalRow = Omit<typeof aiProposals.$inferSelect, "organizationId" | "position">;

export interface ProposalOf {
  task: string;
  subjectType: string;
  subjectId: string;
}

const PROPOSAL_COLUMNS = {
  id: aiProposals.id,
  task: aiProposals.task,
  subjectType: aiProposals.subjectType,
  subjectId: aiProposals.subjectId,
  subjectRevision: aiProposals.subjectRevision,
  requestedBy: aiProposals.requestedBy,
  status: aiProposals.status,
  promptVersion: aiProposals.promptVersion,
  policyVersion: aiProposals.policyVersion,
  actionKey: aiProposals.actionKey,
  values: aiProposals.values,
  reason: aiProposals.reason,
  appliedFields: aiProposals.appliedFields,
  decidedBy: aiProposals.decidedBy,
  decidedAt: aiProposals.decidedAt,
  createdAt: aiProposals.createdAt,
};

const ofSubject = (of: ProposalOf) =>
  and(
    eq(aiProposals.task, of.task),
    eq(aiProposals.subjectType, of.subjectType),
    eq(aiProposals.subjectId, of.subjectId),
  );

/** `null` when one is in flight, since the partial unique index makes a second ask a no-op. */
export async function insertProposalRequest(
  grant: Grant,
  of: ProposalOf & { requestedBy: string | null },
  tx: Executor = executor(),
): Promise<ProposalRow | null> {
  return oneOrNull(
    tx
      .insert(aiProposals)
      .values(scopedValues(grant, of))
      .onConflictDoNothing()
      .returning(PROPOSAL_COLUMNS),
  );
}

export async function findProposalInFlight(
  grant: Grant,
  of: ProposalOf,
  tx: Executor = executor(),
): Promise<ProposalRow | null> {
  return oneOrNull(
    tx
      .select(PROPOSAL_COLUMNS)
      .from(aiProposals)
      .where(scoped(aiProposals, grant, ofSubject(of), eq(aiProposals.status, "requested")))
      .limit(1),
  );
}

export async function findProposal(
  grant: Grant,
  id: string,
  of: ProposalOf | null,
  tx: Executor = executor(),
): Promise<ProposalRow | null> {
  return oneOrNull(
    tx
      .select(PROPOSAL_COLUMNS)
      .from(aiProposals)
      .where(scoped(aiProposals, grant, eq(aiProposals.id, id), of ? ofSubject(of) : undefined))
      .limit(1),
  );
}

export async function lockProposal(
  grant: Grant,
  id: string,
  of: ProposalOf,
  tx: Executor = executor(),
): Promise<ProposalRow | null> {
  return oneOrNull(
    locked(
      aiProposals,
      tx
        .select(PROPOSAL_COLUMNS)
        .from(aiProposals)
        .where(scoped(aiProposals, grant, eq(aiProposals.id, id), ofSubject(of)))
        .limit(1),
    ),
  );
}

const NEWEST = byTime(aiProposals.createdAt, aiProposals.position, "newest");

export async function listProposalRows(
  grant: Grant,
  of: ProposalOf,
  page: { after: string[] | null; take: number },
  tx: Executor = executor(),
): Promise<(ProposalRow & { keys: { at: string; sequence: string } })[]> {
  const rows = await tx
    .select({ ...PROPOSAL_COLUMNS, at: NEWEST.keys.at, sequence: NEWEST.keys.sequence })
    .from(aiProposals)
    .where(scoped(aiProposals, grant, ofSubject(of), NEWEST.after(page.after)))
    .orderBy(...NEWEST.orderBy)
    .limit(page.take);
  return rows.map(({ at, sequence, ...row }) => ({ ...row, keys: { at, sequence } }));
}

export type ProposalSettlement =
  | {
      status: "proposed";
      values: AiProposalValue[];
      promptVersion: number;
      policyVersion: number;
      actionKey: string;
      subjectRevision: number;
    }
  | {
      status: "declined" | "refused";
      reason: string;
      promptVersion: number;
      policyVersion: number;
      actionKey: string;
      subjectRevision: number;
    }
  | { status: "failed"; reason: AiProposalFailure };

/** A proposal already settled or discarded stays as it is. */
export async function settleProposalRow(
  grant: Grant,
  id: string,
  settlement: ProposalSettlement,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(aiProposals)
    .set(settlement)
    .where(scoped(aiProposals, grant, eq(aiProposals.id, id), eq(aiProposals.status, "requested")));
}

/** The transaction must hold the proposal locked. */
export async function decideProposalRow(
  grant: Grant,
  id: string,
  decision: {
    status: Extract<AiProposalStatus, "accepted" | "edited" | "rejected">;
    appliedFields: string[] | null;
    decidedBy: string;
  },
  tx: Executor = executor(),
): Promise<ProposalRow> {
  return one(
    tx
      .update(aiProposals)
      .set({ ...decision, decidedAt: sql`now()` })
      .where(scoped(aiProposals, grant, eq(aiProposals.id, id)))
      .returning(PROPOSAL_COLUMNS),
    "the proposal is locked by its decision",
  );
}

/** Call before locking the subject's row: a decision takes that order, so a delete must too. */
export async function lockProposalsOf(
  grant: Grant,
  subject: { subjectType: string; subjectId: string },
  tx: Executor = executor(),
): Promise<void> {
  await locked(
    aiProposals,
    tx
      .select({ id: aiProposals.id })
      .from(aiProposals)
      .where(
        scoped(
          aiProposals,
          grant,
          eq(aiProposals.subjectType, subject.subjectType),
          eq(aiProposals.subjectId, subject.subjectId),
        ),
      )
      .orderBy(aiProposals.id),
  );
}

/** The transaction must hold them locked. */
export async function deleteProposalsOf(
  grant: Grant,
  subject: { subjectType: string; subjectId: string },
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .delete(aiProposals)
    .where(
      scoped(
        aiProposals,
        grant,
        eq(aiProposals.subjectType, subject.subjectType),
        eq(aiProposals.subjectId, subject.subjectId),
      ),
    );
}

export async function proposalCounts(
  grant: Grant,
  tx: Executor = executor(),
): Promise<{ task: string; promptVersion: number; status: AiProposalStatus; count: number }[]> {
  const rows = await tx
    .select({
      task: aiProposals.task,
      promptVersion: aiProposals.promptVersion,
      status: aiProposals.status,
      count: sql<string>`count(*)`,
    })
    .from(aiProposals)
    .where(scoped(aiProposals, grant, sql`${aiProposals.promptVersion} is not null`))
    .groupBy(aiProposals.task, aiProposals.promptVersion, aiProposals.status)
    .orderBy(aiProposals.task, aiProposals.promptVersion, aiProposals.status);
  return rows.map((row) => ({
    task: row.task,
    promptVersion: row.promptVersion ?? 0,
    status: row.status,
    count: Number(row.count),
  }));
}

export async function deleteOldProposals(
  age: Age,
  batchSize: number,
  tx: Executor = executor(),
): Promise<{ id: string }[]> {
  const old = tx
    .select({ id: aiProposals.id })
    .from(aiProposals)
    .where(crossTenant("ai-expired-proposals", olderThan(aiProposals.createdAt, age)))
    .limit(batchSize);
  return tx
    .delete(aiProposals)
    .where(crossTenant("ai-expired-proposals", inArray(aiProposals.id, old)))
    .returning({ id: aiProposals.id });
}

/** `table` comes from `PROPOSAL_SUBJECTS`, never from a request. */
export async function deleteOrphanedProposals(
  subjectType: string,
  table: PgTable,
  batchSize: number,
  tx: Executor = executor(),
): Promise<{ id: string }[]> {
  const orphaned = tx
    .select({ id: aiProposals.id })
    .from(aiProposals)
    .where(
      crossTenant(
        "ai-orphaned-proposals",
        eq(aiProposals.subjectType, subjectType),
        sql`not exists (select 1 from ${table} as subject where subject.id = ${aiProposals.subjectId})`,
      ),
    )
    .limit(batchSize);
  return tx
    .delete(aiProposals)
    .where(crossTenant("ai-orphaned-proposals", inArray(aiProposals.id, orphaned)))
    .returning({ id: aiProposals.id });
}
