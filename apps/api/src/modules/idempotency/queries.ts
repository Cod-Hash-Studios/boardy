import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { hasPassed } from "../../db/age";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../db/batch";
import { one, oneOrNull, rawRows } from "../../db/returning";
import { crossTenant, type Executor, executor, unscoped } from "../../db/tenant";
import { idempotencyKey } from "./schema";

declare module "../../db/tenant" {
  interface CrossTenantReasons {
    "idempotency-retention": {
      kind: "retention";
      why: "db:cleanup deletes the idempotency keys past their retention, in every organization";
    };
  }
}

export interface KeyScope {
  organizationId: string | null;
  userId: string;
  /** The agent link that sent it, `null` for its person. */
  agentLinkId: string | null;
  operation: string;
  key: string;
}

/** Only the request that made it may answer or free it. */
export interface Reservation {
  id: string;
  scope: KeyScope;
}

/** "Processing", a status no route answers. */
export const IN_FLIGHT = 102;

function inScope({ organizationId, userId, agentLinkId, operation, key }: KeyScope) {
  const sameCall = and(
    eq(idempotencyKey.userId, userId),
    agentLinkId === null
      ? isNull(idempotencyKey.agentLinkId)
      : eq(idempotencyKey.agentLinkId, agentLinkId),
    eq(idempotencyKey.operation, operation),
    eq(idempotencyKey.key, key),
  );
  return organizationId === null
    ? unscoped(idempotencyKey, isNull(idempotencyKey.organizationId), sameCall)
    : // The organization says where the key was sent, not whose it is. It is
      // the session's cached field, so it must never become a grant.
      unscoped(idempotencyKey, eq(idempotencyKey.organizationId, organizationId), sameCall);
}

/** Does not wait: `false` while another request is reserving the key. */
export async function tryLockKey(scope: KeyScope, tx: Executor = executor()): Promise<boolean> {
  const name = [
    scope.organizationId ?? "-",
    scope.userId,
    scope.agentLinkId ?? "person",
    scope.operation,
    scope.key,
  ].join("|");
  const [row] = rawRows<{ locked: boolean }>(
    await tx.execute(sql`select pg_try_advisory_xact_lock(hashtextextended(${name}, 0)) as locked`),
  );
  return row?.locked === true;
}

export async function findKey(scope: KeyScope, tx: Executor = executor()) {
  return oneOrNull(
    tx
      .select({
        fingerprint: idempotencyKey.fingerprint,
        status: idempotencyKey.status,
        response: idempotencyKey.response,
        headers: idempotencyKey.headers,
        live: sql<boolean>`${idempotencyKey.expiresAt} > now()`,
      })
      .from(idempotencyKey)
      .where(inScope(scope))
      .limit(1),
  );
}

/**
 * Compares the expiry in the statement, so it waits on a concurrent answer
 * and then finds it live. `false` in that case.
 */
export async function deleteKey(scope: KeyScope, tx: Executor = executor()): Promise<boolean> {
  const deleted = await tx
    .delete(idempotencyKey)
    .where(and(inScope(scope), hasPassed(idempotencyKey.expiresAt)))
    .returning({ id: idempotencyKey.id });
  return deleted.length > 0;
}

export async function insertReservation(
  scope: KeyScope,
  values: { fingerprint: string; seconds: number },
  tx: Executor = executor(),
): Promise<string> {
  const row = await one(
    tx
      .insert(idempotencyKey)
      .values({
        ...scope,
        fingerprint: values.fingerprint,
        status: IN_FLIGHT,
        response: {},
        expiresAt: sql`now() + make_interval(secs => ${values.seconds})`,
      })
      .returning({ id: idempotencyKey.id }),
    "an insert answers its row",
  );
  return row.id;
}

/** Matches the row id too: after expiry, a repeat may hold a new row for the same key. */
function ownReservation({ id, scope }: Reservation) {
  return and(inScope(scope), eq(idempotencyKey.id, id), eq(idempotencyKey.status, IN_FLIGHT));
}

/** `false` when the reservation is no longer this request's. */
export async function answerReservation(
  reservation: Reservation,
  values: { status: number; response: unknown; headers: Record<string, string>; seconds: number },
  tx: Executor = executor(),
): Promise<boolean> {
  const answered = await tx
    .update(idempotencyKey)
    .set({
      status: values.status,
      response: values.response,
      headers: values.headers,
      expiresAt: sql`now() + make_interval(secs => ${values.seconds})`,
    })
    .where(ownReservation(reservation))
    .returning({ id: idempotencyKey.id });
  return answered.length > 0;
}

export async function deleteReservation(
  reservation: Reservation,
  tx: Executor = executor(),
): Promise<void> {
  await tx.delete(idempotencyKey).where(ownReservation(reservation));
}

export function deleteExpiredKeys(options: BatchOptions = {}): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteExpiredKeys",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(idempotencyKey)
        .where(
          crossTenant(
            "idempotency-retention",
            inArray(
              idempotencyKey.id,
              tx
                .select({ id: idempotencyKey.id })
                .from(idempotencyKey)
                .where(hasPassed(idempotencyKey.expiresAt))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ id: idempotencyKey.id }),
  }).then(rowsRead);
}
