import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { fromNow, hasPassed } from "../../../db/age";
import { one, oneOrNull } from "../../../db/returning";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  liveOrganization,
  locked,
  scoped,
  scopedValues,
  tenantFrom,
} from "../../../db/tenant";
import { aiReservations, aiRuns } from "../schema";

declare module "../../../db/tenant" {
  interface CrossTenantReasons {
    "ai-due-runs": {
      kind: "job";
      why: "the poller checks the long runs whose check is due, in every organization, each then read under its own grant";
    };
    "ai-settled-runs": {
      kind: "retention";
      why: "db:cleanup deletes the settled runs past their retention, in every organization";
    };
  }
  interface TenantLookupReasons {
    "ai-run-callback": "a vendor's callback names a run by its id, whose organization it does not know";
  }
  interface GrantReasons {
    "ai-due-run": "a long run the poller claimed names the organization whose vendor job it checks";
    "ai-run-callback": "a run a vendor's callback names, its token checked against the run's id, names the organization it is checked for";
  }
}

export type RunRow = Omit<typeof aiRuns.$inferSelect, "organizationId">;

/** Written in the transaction that reserves its cost, before the vendor is asked. */
export async function insertRun(
  grant: Grant,
  values: Pick<
    typeof aiRuns.$inferInsert,
    "task" | "subjectId" | "vendor" | "endpoint" | "model" | "idempotencyKey" | "runSeconds"
  >,
  startSeconds: number,
  tx: Executor = executor(),
): Promise<string> {
  const row = await one(
    tx
      .insert(aiRuns)
      .values({
        ...scopedValues(grant, values),
        // The start's deadline, until the vendor answers.
        deadlineAt: fromNow({ seconds: startSeconds }),
        nextCheckAt: fromNow({ seconds: startSeconds }),
      })
      .returning({ id: aiRuns.id }),
    "the run was not written",
  );
  return row.id;
}

export async function findRun(
  grant: Grant,
  task: string,
  subjectId: string,
  tx: Executor = executor(),
): Promise<RunRow | null> {
  const row = await oneOrNull(
    tx
      .select()
      .from(aiRuns)
      .where(scoped(aiRuns, grant, eq(aiRuns.task, task), eq(aiRuns.subjectId, subjectId)))
      .limit(1),
  );
  return row ? withoutOrganization(row) : null;
}

function withoutOrganization({ organizationId: _o, ...row }: typeof aiRuns.$inferSelect): RunRow {
  return row;
}

/** Locking makes its settlement and its start wait for each other. */
export async function lockRun(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<RunRow | null> {
  const row = await oneOrNull(
    locked(
      aiRuns,
      tx
        .select()
        .from(aiRuns)
        .where(scoped(aiRuns, grant, eq(aiRuns.id, id)))
        .limit(1),
    ),
  );
  return row ? withoutOrganization(row) : null;
}

/** Stores the vendor's job id the moment it answers, so a retried start never asks again. */
export async function markRunning(
  grant: Grant,
  id: string,
  vendorJobId: string,
  seconds: number,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(aiRuns)
    .set({
      status: "running",
      vendorJobId,
      deadlineAt: sql`${aiRuns.createdAt} + make_interval(secs => ${aiRuns.runSeconds})`,
      nextCheckAt: fromNow({ seconds }),
      leaseUntil: null,
    })
    .where(scoped(aiRuns, grant, eq(aiRuns.id, id), eq(aiRuns.status, "submitting")));
}

export async function deferRun(
  grant: Grant,
  id: string,
  seconds: number,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(aiRuns)
    .set({ nextCheckAt: fromNow({ seconds }), checks: sql`${aiRuns.checks} + 1`, leaseUntil: null })
    .where(scoped(aiRuns, grant, eq(aiRuns.id, id), eq(aiRuns.status, "running")));
}

/** Its discard becomes due if the vendor holds a copy. */
export async function markSettled(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(aiRuns)
    .set({ status: "settled", settledAt: sql`now()`, leaseUntil: null })
    .where(scoped(aiRuns, grant, eq(aiRuns.id, id)));
}

export async function markDiscarded(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(aiRuns)
    .set({ discardedAt: sql`now()`, leaseUntil: null })
    .where(scoped(aiRuns, grant, eq(aiRuns.id, id), eq(aiRuns.status, "settled")));
}

/** For a run the vendor refused to start, so a retry starts it afresh. */
export async function deleteRun(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<void> {
  await tx.delete(aiRuns).where(scoped(aiRuns, grant, eq(aiRuns.id, id)));
}

/** By the database's clock. The start's deadline while submitting, the run's own once running. */
export async function runPastDeadline(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<boolean> {
  const row = await oneOrNull(
    tx
      .select({ id: aiRuns.id })
      .from(aiRuns)
      .where(scoped(aiRuns, grant, eq(aiRuns.id, id), hasPassed(aiRuns.deadlineAt)))
      .limit(1),
  );
  return row !== null;
}

/** Its columns are what the ledger row is written from. */
export async function reservationOf(
  grant: Grant,
  idempotencyKey: string,
  tx: Executor = executor(),
): Promise<Omit<typeof aiReservations.$inferSelect, "organizationId"> | null> {
  const row = await oneOrNull(
    tx
      .select()
      .from(aiReservations)
      .where(scoped(aiReservations, grant, eq(aiReservations.idempotencyKey, idempotencyKey)))
      .limit(1),
  );
  if (!row) return null;
  const { organizationId: _o, ...reservation } = row;
  return reservation;
}

/**
 * Leases each claimed run so no other poller checks it meanwhile. The checks run after the commit,
 * outside any transaction.
 */
export async function claimDueRuns(
  batchSize: number,
  leaseSeconds: number,
  tx: Executor = executor(),
): Promise<{ id: string; grant: Grant }[]> {
  const rows = await locked(
    aiRuns,
    tx
      .select({ id: aiRuns.id, organizationId: aiRuns.organizationId })
      .from(aiRuns)
      .where(
        crossTenant(
          "ai-due-runs",
          and(
            or(isNull(aiRuns.leaseUntil), hasPassed(aiRuns.leaseUntil)),
            or(
              // A deleted organization's result is never fetched.
              and(
                liveOrganization(aiRuns.organizationId),
                or(
                  and(
                    eq(aiRuns.status, "running"),
                    or(hasPassed(aiRuns.nextCheckAt), hasPassed(aiRuns.deadlineAt)),
                  ),
                  // A start that got no answer before its deadline is lost.
                  and(eq(aiRuns.status, "submitting"), hasPassed(aiRuns.deadlineAt)),
                ),
              ),
              // A deleted organization's vendor copy is still erased.
              and(
                eq(aiRuns.status, "settled"),
                isNotNull(aiRuns.vendorJobId),
                isNull(aiRuns.discardedAt),
                isNull(aiRuns.discardAbandonedAt),
                sql`${aiRuns.settledAt} > now() - make_interval(days => ${DISCARD_WINDOW_DAYS})`,
              ),
            ),
          ),
        ),
      )
      // Checks and deadlines before discards, so a run's end never waits on a copy.
      .orderBy(sql`(${aiRuns.status} = 'settled')`, aiRuns.id)
      .limit(batchSize),
    { skipLocked: true },
  );
  if (rows.length === 0) return [];
  await tx
    .update(aiRuns)
    .set({ leaseUntil: fromNow({ seconds: leaseSeconds }) })
    .where(
      crossTenant(
        "ai-due-runs",
        inArray(
          aiRuns.id,
          rows.map(({ id }) => id),
        ),
      ),
    );
  return rows.map(({ id, organizationId }) => ({
    id,
    grant: grantAccess(organizationId, "ai-due-run"),
  }));
}

/** `null` unless the run exists in a live organization. */
export async function runOfCallback(
  id: string,
  tx: Executor = executor(),
): Promise<(RunRow & { grant: Grant }) | null> {
  const row = await oneOrNull(
    tx
      .select()
      .from(aiRuns)
      .where(tenantFrom("ai-run-callback", aiRuns, eq(aiRuns.id, id)))
      .limit(1),
  );
  if (!row) return null;
  return { ...withoutOrganization(row), grant: grantAccess(row.organizationId, "ai-run-callback") };
}

/** AssemblyAI's own retention (`AI_ENDPOINTS`), past which it forgot the run anyway. */
export const DISCARD_WINDOW_DAYS = 30;

/** A subject's next start reads the settled row, so it is kept this long. */
export const RUN_RETENTION_DAYS = 90;

/** The poller logs each one returned as an error. */
export async function abandonDiscards(
  tx: Executor = executor(),
): Promise<{ id: string; task: string }[]> {
  return tx
    .update(aiRuns)
    .set({ discardAbandonedAt: sql`now()` })
    .where(
      crossTenant(
        "ai-due-runs",
        and(
          eq(aiRuns.status, "settled"),
          isNotNull(aiRuns.vendorJobId),
          isNull(aiRuns.discardedAt),
          isNull(aiRuns.discardAbandonedAt),
          sql`${aiRuns.settledAt} <= now() - make_interval(days => ${DISCARD_WINDOW_DAYS})`,
        ),
      ),
    )
    .returning({ id: aiRuns.id, task: aiRuns.task });
}

/** Only runs with no vendor copy left to discard. */
export async function deleteSettledRuns(
  batchSize: number,
  tx: Executor = executor(),
): Promise<{ id: string }[]> {
  const doomed = tx
    .select({ id: aiRuns.id })
    .from(aiRuns)
    .where(
      crossTenant(
        "ai-settled-runs",
        and(
          eq(aiRuns.status, "settled"),
          sql`${aiRuns.settledAt} < now() - make_interval(days => ${RUN_RETENTION_DAYS})`,
          or(
            isNull(aiRuns.vendorJobId),
            isNotNull(aiRuns.discardedAt),
            isNotNull(aiRuns.discardAbandonedAt),
          ),
        ),
      ),
    )
    .limit(batchSize);
  return tx
    .delete(aiRuns)
    .where(crossTenant("ai-settled-runs", inArray(aiRuns.id, doomed)))
    .returning({ id: aiRuns.id });
}
