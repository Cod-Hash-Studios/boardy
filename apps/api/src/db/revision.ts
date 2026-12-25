import { type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

/**
 * A row's next revision, computed in the write itself. A value read earlier
 * in JavaScript could be stale. No revision is raised anywhere else.
 *
 *     .set({ ...input, revision: bumpRevision(invoices.revision) })
 */
export function bumpRevision(column: PgColumn): SQL<number> {
  return sql<number>`${column} + 1`;
}
