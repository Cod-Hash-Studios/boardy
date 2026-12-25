import type { AuditAction } from "@app/types";
import { and, eq, gte, inArray, or, sql } from "drizzle-orm";
import { type Age, olderThan } from "../../db/age";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../db/batch";
import { newestFirst } from "../../db/keyset";
import { one } from "../../db/returning";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  scoped,
  scopedValues,
} from "../../db/tenant";
import { auditLog } from "./schema";

/* The only file that reads or writes the audit table. */

declare module "../../db/tenant" {
  interface CrossTenantReasons {
    "audit-retention": {
      kind: "retention";
      why: "db:cleanup deletes entries past the retention window: bounded by time, it returns ids to count, never rows to a caller";
    };
    "gdpr-erasure": {
      kind: "erasure";
      why: "a deleted account's name, and its address where it was invited, leave the audit log of every organization: scoped to one, the person would stay in all the others";
    };
  }
}

export async function insertAuditRows(
  rows: { grant: Grant; values: Omit<typeof auditLog.$inferInsert, "organizationId"> }[],
  tx: Executor = executor(),
): Promise<void> {
  await tx.insert(auditLog).values(rows.map(({ grant, values }) => scopedValues(grant, values)));
}

export interface ListAuditInput {
  grant: Grant;
  action?: AuditAction;
  actorId?: string;
  after: string[] | null;
  take: number;
}

const NEWEST = newestFirst(auditLog.createdAt, auditLog.position);

export async function listAuditEntries(
  input: ListAuditInput,
  tx: Executor = executor(),
): Promise<(typeof auditLog.$inferSelect & { keys: { at: string; sequence: string } })[]> {
  const rows = await tx
    .select({ row: auditLog, at: NEWEST.keys.at, sequence: NEWEST.keys.sequence })
    .from(auditLog)
    .where(
      scoped(
        auditLog,
        input.grant,
        input.action ? eq(auditLog.action, input.action) : undefined,
        input.actorId ? eq(auditLog.actorId, input.actorId) : undefined,
        NEWEST.after(input.after),
      ),
    )
    .orderBy(...NEWEST.orderBy)
    .limit(input.take);
  return rows.map(({ row, at, sequence }) => ({ ...row, keys: { at, sequence } }));
}

/** A moment every entry written before it is committed by, whatever the machines' clocks say. */
export async function settledMoment(tx: Executor = executor()): Promise<Date> {
  const row = await one(
    tx
      .select({ at: sql`now() - interval '10 seconds'`.mapWith(auditLog.createdAt) })
      .from(sql`(select 1) as moment`),
    "the database told no time",
  );
  return row.at;
}

/** The entries since a moment about some subjects, and those of some actions whatever their subject. */
export async function entriesSince(
  grant: Grant,
  since: Date,
  about: { targetIds: readonly string[]; actions: readonly AuditAction[] },
  take: number,
  tx: Executor = executor(),
): Promise<{ action: string; targetId: string | null; metadata: unknown }[]> {
  return tx
    .select({ action: auditLog.action, targetId: auditLog.targetId, metadata: auditLog.metadata })
    .from(auditLog)
    .where(
      scoped(
        auditLog,
        grant,
        and(
          gte(auditLog.createdAt, since),
          or(
            inArray(auditLog.targetId, [...about.targetIds]),
            inArray(auditLog.action, [...about.actions]),
          ),
        ),
      ),
    )
    .limit(take);
}

/**
 * The invitee is not the actor of an invitation entry, so `scrubAuditActor`
 * misses it. The key stays, so the entry still reads as an invitation.
 */
export async function scrubInvitedAddress(
  email: string,
  tx: Executor = executor(),
): Promise<number> {
  const scrubbed = await tx
    .update(auditLog)
    .set({ metadata: sql`jsonb_set(${auditLog.metadata}, '{email}', '"[erased]"')` })
    .where(
      crossTenant("gdpr-erasure", sql`${auditLog.metadata} ->> 'email' = ${email.toLowerCase()}`),
    )
    .returning({ id: auditLog.id });
  return scrubbed.length;
}

/**
 * Removes the actor's label, a name or an email. The foreign key already sets
 * `actor_id` to null when the account goes; the label would otherwise remain.
 */
export async function scrubAuditActor(userId: string, tx: Executor = executor()): Promise<number> {
  const scrubbed = await tx
    .update(auditLog)
    .set({ actorLabel: null })
    .where(crossTenant("gdpr-erasure", eq(auditLog.actorId, userId)))
    .returning({ id: auditLog.id });
  return scrubbed.length;
}

/** Crosses tenants: the retention window belongs to the installation, not an organization. */
export function purgeAuditEntriesOlderThan(age: Age, options: BatchOptions = {}): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "purgeAuditEntriesOlderThan",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(auditLog)
        .where(
          crossTenant(
            "audit-retention",
            inArray(
              auditLog.id,
              tx
                .select({ id: auditLog.id })
                .from(auditLog)
                .where(olderThan(auditLog.createdAt, age))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ id: auditLog.id }),
  }).then(rowsRead);
}
