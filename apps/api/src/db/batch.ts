import { log } from "../common/logger";
import { db } from "./client";
import type { Executor } from "./tenant";

/**
 * Batched maintenance: draining a large backlog without holding locks or
 * memory for the whole run.
 *
 * Compare dates through a typed column (`lt(column, date)`), never a raw `sql`
 * fragment: postgres-js rejects a `Date` bound to a parameter it typed as text.
 */

/** One statement's worth. Small enough to hold no lock long, large enough to drain. */
export const BATCH_SIZE = 5_000;

export interface BatchOptions {
  tx?: Executor;
  batchSize?: number;
}

/**
 * Fills a batched task's defaults: the pool, where each batch commits on its
 * own, unless a transaction is given. The only place a module's queries reach
 * the pool directly. Elsewhere a pool statement inside a transaction would not
 * see its writes and could wait on it forever.
 */
export function batchOptions({ tx, batchSize = BATCH_SIZE }: BatchOptions = {}): {
  tx: Executor;
  batchSize: number;
} {
  return { tx: tx ?? db, batchSize };
}

/** The default bound on batches per run. The next run resumes past it. */
export const MAX_BATCHES = 1_000;

/** How a drain pages its backlog: after a cursor, or a page that consumes the rows it returns. */
type Paging<Row, Cursor> =
  | {
      /** `null` for the first batch. */
      page: (cursor: Cursor | null) => Promise<readonly Row[]>;
      /** The cursor after a batch's last row. */
      cursorOf: (row: Row) => Cursor;
      consumes?: undefined;
    }
  | {
      /** The next batch, read afresh: the page consumes its rows, so the next read skips them. */
      page: () => Promise<readonly Row[]>;
      consumes: true;
      cursorOf?: undefined;
    };

export type Drain<Row, Cursor> = Paging<Row, Cursor> & {
  /** Named in the warning when a run stops at its bound. */
  label: string;
  /** Runs on each row in order before the next batch is read. */
  each?: (row: Row) => Promise<void>;
  batchSize: number;
  maxBatches?: number;
};

/** `exhausted` is false when the run stopped at its bound. */
export interface Drained {
  read: number;
  exhausted: boolean;
}

export const rowsRead = ({ read }: Drained): number => read;

/**
 * The API's one batch loop. It reads batches until one comes short
 * (`exhausted`) or `maxBatches` is reached, then warns and lets the next run
 * resume. It counts returned rows, not the driver's row count, which a
 * statement's shape changes. On the pool each batch commits alone, so a
 * failure keeps what was done.
 */
export async function drain<Row, Cursor = never>(options: Drain<Row, Cursor>): Promise<Drained> {
  const { label, each, batchSize, maxBatches = MAX_BATCHES } = options;
  let cursor: Cursor | null = null;
  let read = 0;
  for (let batch = 0; batch < maxBatches; batch++) {
    const rows = options.consumes ? await options.page() : await options.page(cursor);
    read += rows.length;
    if (each) for (const row of rows) await each(row);
    const last = rows.at(-1);
    if (last === undefined || rows.length < batchSize) return { read, exhausted: true };
    if (!options.consumes) cursor = options.cursorOf(last);
  }
  log.warn("a backlog stopped at its bound, the next run resumes", {
    label,
    read,
    batches: maxBatches,
  });
  return { read, exhausted: false };
}

/** One step of a scheduled job, declared in a module's `maintenance.ts`. `run` returns the rows touched. */
export interface MaintenanceTask {
  label: string;
  run: (tx?: Executor) => Promise<number>;
}
