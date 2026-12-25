import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Whether one of our transactions is open. Kept apart from `db/tenant.ts`
 * because the outbound door and the email sender may not import the database.
 */
export interface TransactionScope {
  readonly open: boolean;
}

const scopes = new AsyncLocalStorage<TransactionScope>();

/** Called by `db/tenant.ts` alone. */
export function runInTransactionScope<T>(scope: TransactionScope, fn: () => T): T {
  return scopes.run(scope, fn);
}

/**
 * Throws inside an open transaction. An email or vendor call there would
 * hold the connection and locks, and would leave even after a rollback.
 */
export function refuseInsideTransaction(what: string): void {
  if (scopes.getStore()?.open)
    throw new Error(
      `${what} inside an open transaction: hand it to afterCommit(), or enqueue a job in the transaction`,
    );
}

/**
 * Runs `fn` outside any transaction scope, for a send no request awaits,
 * such as Sentry's buffered transport. Otherwise a fault reported inside a
 * transaction would be refused and the 500 left unreported.
 */
export function outsideTransactionScope<T>(fn: () => T): T {
  return scopes.exit(fn);
}
