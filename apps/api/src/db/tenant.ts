import { AsyncLocalStorage } from "node:async_hooks";
import {
  and,
  eq,
  exists,
  getTableName,
  is,
  isNull,
  type SQL,
  type SQLWrapper,
  Table,
} from "drizzle-orm";
import { reportError } from "../common/observability";
import { runInTransactionScope } from "../common/transaction-scope";
import { db } from "./client";
import { organization } from "./schema/auth";
import { type LockedTable, lockRankOf, type TenantTable, type UntenantedTable } from "./tables";

/** Never exported: no file but this one can name what makes a `Grant`. */
declare const GRANTED: unique symbol;

/**
 * Access to one organization's rows. A bare id from a request, a session or a
 * row reaches tenant rows only once a door turns it into a grant. The doors
 * are `grantAccess()`'s callers, in `db/`,
 * the auth module and a module's `queries.ts`.
 */
export interface Grant {
  readonly organizationId: string;
  readonly [GRANTED]: true;
}

/**
 * Why a door may grant access, each reason declared beside its door:
 *
 *     declare module "../../db/tenant" {
 *       interface GrantReasons {
 *         "vendor-invoice": "a vendor's signed event names an invoice, and the invoice names its organization";
 *       }
 *     }
 */
export interface GrantReasons extends Record<never, string> {
  "job-payload": "a job's payload holds the organization enqueue() wrote from its enqueuer's grant, read back by the runner from what pg-boss stored (db/jobs.ts, organizationJob())";
}

export type GrantReason = keyof GrantReasons;

/** The one maker of a `Grant`, called by the doors alone. */
export function grantAccess(organizationId: string, reason: GrantReason): Grant {
  // `reason` is for the type system and the reader of the door.
  void reason;
  return Object.freeze({ organizationId }) as Grant;
}

/**
 * The tenant filter of every organization-scoped read. One way to write it
 * means a reviewer looks for one word:
 *
 *     .where(scoped(invoices, grant, eq(invoices.status, status)))
 */
export function scoped(
  table: TenantTable,
  grant: Grant,
  ...rest: (SQL | undefined)[]
): SQL | undefined {
  return and(eq(table.organizationId, grant.organizationId), ...rest);
}

/** The organization's own row. The table is global, so `scoped()` does not take it. */
export function ownOrganization(grant: Grant, ...rest: (SQL | undefined)[]): SQL | undefined {
  return and(eq(organization.id, grant.organizationId), ...rest);
}

/** The tenant on the way in, after the spread so a caller's values cannot override it. */
export function scopedValues<T extends object>(
  grant: Grant,
  values: T,
): T & { organizationId: string } {
  return { ...values, organizationId: grant.organizationId };
}

/**
 * The pooled client or a transaction. Declared here so services and policies
 * can type a transaction without importing the client, which only `queries.ts` may.
 */
export type Executor = typeof db | Transaction;

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Never exported: no file but this one can name what makes a `Tx`. */
declare const OPENED: unique symbol;

/**
 * A transaction `withTransaction` opened or joined, its only producer.
 * Work that must commit with the caller's change, such as `recordAudit` or
 * `enqueue`, takes a `Tx`, so passing the pool does not compile.
 */
export type Tx = Transaction & { readonly [OPENED]: true };

/**
 * Runs a guard's read and its write on one connection, atomically.
 *
 * This does **not** protect against a concurrent change: it runs at READ
 * COMMITTED, where a plain `SELECT` takes no lock. A guard that must hold
 * reads through `locked()`, in a query without an outer join, because
 * Postgres refuses `FOR UPDATE` on an outer join's nullable side.
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  // Join the outer transaction: a second connection would not see its
  // writes and would wait on its locks.
  const current = ambient.getStore();
  if (current?.tx) return fn(current.tx);
  if (current?.open) return fn(await current.open());
  const after: (() => Promise<void>)[] = [];
  const result = await db.transaction((transaction) => {
    const tx = transaction as Tx;
    return enter({ tx, afterCommit: after }, () => fn(tx));
  });
  await runCommitted(after);
  return result;
}

/** Thrown into a deferred transaction its owner settles without committing. */
class Settled extends Error {
  override name = "Settled";
}

/**
 * A transaction opened by the first `withTransaction` inside `work` and
 * settled by `work`'s `commit` flag. No connection is held before the first
 * write, so earlier waits happen outside a transaction.
 *
 * `defineRoute()` runs each request in one, so a route's work and its
 * idempotent answer commit together. A throw or a failed commit rolls back
 * and reaches the caller.
 */
export async function deferTransaction<T>(
  work: () => Promise<{ commit: boolean; value: T }>,
): Promise<T> {
  if (ambient.getStore()) throw new Error("A deferred transaction opens outside any other");
  let settle: (commit: boolean) => void = () => undefined;
  const settled = new Promise<boolean>((resolve) => {
    settle = resolve;
  });
  let finished: Promise<void> = Promise.resolve();
  let opening: Promise<Tx> | null = null;
  const store: AmbientStore = { afterCommit: [] };
  store.open = () => {
    opening ??= new Promise<Tx>((resolve, reject) => {
      finished = db
        .transaction(async (transaction) => {
          const tx = transaction as Tx;
          store.tx = tx;
          resolve(tx);
          if (!(await settled)) throw new Settled();
        })
        .catch((error: unknown) => {
          reject(error);
          if (!(error instanceof Settled)) throw error;
        });
    });
    return opening;
  };

  let outcome: { commit: boolean; value: T };
  try {
    outcome = await enter(store, work);
  } catch (error) {
    settle(false);
    await finished.catch(() => undefined);
    throw error;
  }
  settle(outcome.commit);
  await finished;
  if (outcome.commit) await runCommitted(store.afterCommit);
  return outcome.value;
}

/**
 * Runs the after-commit steps in turn. A step that throws is reported, not
 * rethrown: a 500 for a committed change would make the client retry done work.
 */
async function runCommitted(steps: readonly (() => Promise<void>)[]): Promise<void> {
  for (const next of steps) {
    try {
      await next();
    } catch (error) {
      reportError("a step after a commit failed", error);
    }
  }
}

/**
 * Runs `next` after the current transaction commits, never after a rollback.
 * In a deferred transaction it waits for the owner's commit. Throws outside a
 * transaction. A fault in `next` is only reported, so an
 * effect that must not be lost is a job enqueued in the transaction instead.
 */
export function afterCommit(next: () => Promise<void> | void): void {
  const current = ambient.getStore();
  if (!current)
    throw new Error(
      "afterCommit() outside a transaction: call it inside withTransaction, or make the effect directly",
    );
  current.afterCommit.push(async () => next());
}

/**
 * One value per `key` per transaction, which callers add to, and one `send`
 * of it after the commit. Realtime uses it to send one notify per transaction
 * after the commit, since a notify inside would take the global notify lock
 * under the row locks.
 */
export function gatheredAfterCommit<T>(
  key: object,
  start: () => T,
  send: (gathered: T) => Promise<void>,
): T {
  const current = ambient.getStore();
  if (!current)
    throw new Error("gatheredAfterCommit() outside a transaction: call it inside withTransaction");
  current.gathered ??= new Map();
  if (current.gathered.has(key)) return current.gathered.get(key) as T;
  const gathered = start();
  current.gathered.set(key, gathered);
  current.afterCommit.push(() => send(gathered));
  return gathered;
}

/** Whether the call runs in one of our transactions, a deferred one not yet opened included. */
export function inTransaction(): boolean {
  return ambient.getStore() !== undefined;
}

/**
 * The current transaction, or the pool. Every `queries.ts` defaults to it, so
 * a read inside a transaction sees that transaction's writes.
 */
export function executor(): Executor {
  return ambient.getStore()?.tx ?? db;
}

/** The transaction a call runs in. A deferred one has only `open` until first used. */
interface AmbientStore {
  tx?: Tx;
  open?: () => Promise<Tx>;
  afterCommit: (() => Promise<void>)[];
  /** What `gatheredAfterCommit()` gathers, by its key. */
  gathered?: Map<object, unknown>;
  /** The lowest-ranked table (`db/tables.ts`) the transaction has locked rows of. */
  lowest?: LockedTable;
}

/** A Drizzle select, which can lock and names its table in `_.config.table` (Drizzle 0.45). */
interface Lockable<R> {
  for(strength: "update", config?: { skipLocked?: boolean; noWait?: boolean }): R;
  _?: { config?: { table?: unknown } };
}

/** The table a select reads from, or `undefined` for a subquery, a view or none. */
function tableRead(query: Lockable<unknown>): Table | undefined {
  const table = query._?.config?.table;
  return is(table, Table) ? table : undefined;
}

/**
 * The one way to lock rows (`FOR UPDATE`), so every transaction locks tables
 * in their rank order (`db/tables.ts`). A lock against that order, or outside
 * a transaction, throws before it runs. An `update` or `delete` locks rows
 * unseen, so a transaction writing several tables locks them here first.
 */
export function locked<R>(
  table: LockedTable,
  query: Lockable<R>,
  config?: { skipLocked?: boolean },
): R {
  const store = ambient.getStore();
  // Outside a transaction the lock ends before the write it protects.
  const name = getTableName(table);
  if (!store?.tx)
    throw new Error(`${name} is locked outside a transaction: call it inside withTransaction`);
  // Judging another table's rank than the one read would misorder the lock.
  const read = tableRead(query);
  if (read !== table)
    throw new Error(
      `locked(${name}) reads ${read ? getTableName(read) : "no table"}: name the table its query selects from`,
    );
  const lowest = store.lowest;
  if (lowest !== undefined && lockRankOf(table) < lockRankOf(lowest))
    throw new Error(
      `${name} is locked after ${getTableName(lowest)}, against the lock ranks (db/tables.ts)`,
    );
  if (lowest === undefined || lockRankOf(table) > lockRankOf(lowest)) store.lowest = table;
  return query.for("update", config);
}

const ambient = new AsyncLocalStorage<AmbientStore>();

/**
 * Runs `fn` in `store` and tells `common/transaction-scope.ts` whether a
 * transaction is open, for `refuseInsideTransaction()`.
 */
function enter<T>(store: AmbientStore, fn: () => T): T {
  return ambient.run(store, () =>
    runInTransactionScope(
      {
        get open() {
          return store.tx !== undefined;
        },
      },
      fn,
    ),
  );
}

/**
 * A filter on a table with no tenant. It does nothing at run time but makes
 * the exception visible and searchable. A tenant table does not compile here.
 */
export function unscoped(
  table: UntenantedTable,
  ...conditions: (SQL | undefined)[]
): SQL | undefined {
  // `table` is for the type system and the reader of the query.
  void table;
  return and(...conditions);
}

/**
 * The kinds of statement allowed across every organization. Each reaches a
 * deleted organization's rows too, by design.
 *
 * - `retention`: cleanup of expired or orphaned rows.
 * - `erasure`: a deleted person's data leaving every organization.
 * - `access`: a person's own rows, read for their access request (`jobs/export-person.ts`).
 * - `deletion`: an organization's own deletion and purge.
 * - `platform`: a platform admin's counts and broadcasts.
 * - `membership`: a person's own memberships, scoped by the join on `member`.
 * - `job`: claiming due work, with `liveOrganization()` where a deleted
 *   organization's work must not run.
 *
 * A visitor's or a vendor's lookup is not one: it goes through `tenantFrom()`.
 */
export type CrossTenantKind =
  | "retention"
  | "erasure"
  | "access"
  | "deletion"
  | "platform"
  | "membership"
  | "job";

/**
 * Why a statement may cross every organization, declared in the `queries.ts`
 * that holds it, with its kind and justification:
 *
 *     declare module "../../db/tenant" {
 *       interface CrossTenantReasons {
 *         "invitation-expiry": { kind: "retention"; why: "db:cleanup marks pending invitations past their expiry as expired, in every organization" };
 *       }
 *     }
 *
 * `crossTenant()` ignores a tenant on purpose, the exact shape of a leak, so
 * each use names a declared reason. A reason without a `CrossTenantKind` is
 * refused. Biome allows `crossTenant` only in `queries.ts`.
 */
export interface CrossTenantReasons extends Record<never, CrossTenantDeclaration> {}

/** What a reason of `CrossTenantReasons` declares. */
export interface CrossTenantDeclaration {
  kind: CrossTenantKind;
  why: string;
}

export type CrossTenantReason = {
  [R in keyof CrossTenantReasons]: CrossTenantReasons[R] extends CrossTenantDeclaration ? R : never;
}[keyof CrossTenantReasons];

export function crossTenant(
  reason: CrossTenantReason,
  ...conditions: (SQL | undefined)[]
): SQL | undefined {
  // `reason` is for the type system and the reader of the query.
  void reason;
  return and(...conditions);
}

/**
 * The organization is live: its deletion was not asked for. A deleted one is
 * no one's at once, before the purge reaches its rows.
 */
export function liveOrganization(organizationId: SQLWrapper | string): SQL {
  return exists(
    db
      .select({ id: organization.id })
      .from(organization)
      .where(and(eq(organization.id, organizationId), isNull(organization.deletedAt))),
  );
}

/**
 * Why a statement finds a tenant's row from outside input, such as a public
 * token or a vendor's callback, declared beside its statement:
 *
 *     declare module "../../db/tenant" {
 *       interface TenantLookupReasons {
 *         "public-invoice": "a signed-out visitor opens a shared invoice by its token";
 *       }
 *     }
 *
 * Kept apart from `CrossTenantReasons` so such a lookup must use
 * `tenantFrom()`, which keeps the organization live.
 */
export interface TenantLookupReasons extends Record<never, string> {}

export type TenantLookupReason = keyof TenantLookupReasons;

/**
 * Finds a tenant's row from public or vendor input, only in a live
 * organization. A deleted organization's public pages and vendor callbacks
 * stop at once, not when the purge runs.
 */
export function tenantFrom(
  reason: TenantLookupReason,
  table: TenantTable,
  ...conditions: (SQL | undefined)[]
): SQL | undefined {
  void reason;
  return and(liveOrganization(table.organizationId), ...conditions);
}
