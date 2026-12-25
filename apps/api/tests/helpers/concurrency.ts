import type { TransactionSql } from "./db";
import { whileLocked } from "./db";

/** Its name says what the write must do once the held rows change. */
export interface Case {
  name: string;
  run: () => Promise<void>;
}

/** Starts `work` while a second connection holds the rows, released once it waits on them. */
export function beside<T>(
  hold: (tx: TransactionSql) => Promise<unknown>,
  work: () => Promise<T>,
): Promise<T> {
  return whileLocked(hold, work, { waiters: 1 });
}
