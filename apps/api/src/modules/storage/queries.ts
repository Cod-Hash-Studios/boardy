import { and, eq, type SQL, sql } from "drizzle-orm";
import { oldestFirst } from "../../db/keyset";
import { oneOrNull } from "../../db/returning";
import { OBJECT_COLUMNS } from "../../db/tables";
import { crossTenant, type Executor, executor, type Grant, unscoped } from "../../db/tenant";
import type { ObjectKey } from "./keys";
import { storedObjects } from "./schema";

declare module "../../db/tenant" {
  interface CrossTenantReasons {
    "storage-sweep": {
      kind: "retention";
      why: "the sweep deletes the objects no row of any organization names, the ledger being every organization's, a purged one's included";
    };
  }
}

/** Committed on its own before the upload, so no object exists that no row tracks. */
export async function insertStoredObject(
  grant: Grant,
  values: Omit<typeof storedObjects.$inferInsert, "organizationId" | "storedAt" | "sweepAttempts">,
  tx: Executor = executor(),
): Promise<void> {
  await tx.insert(storedObjects).values({ ...values, organizationId: grant.organizationId });
}

/** An object received as a stream: its digest and size, known once its last byte is. */
export async function setStoredDigest(
  grant: Grant,
  key: ObjectKey,
  digest: { sha256: string; bytes: number },
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .update(storedObjects)
    .set(digest)
    .where(
      unscoped(
        storedObjects,
        eq(storedObjects.organizationId, grant.organizationId),
        eq(storedObjects.key, key),
      ),
    );
}

/** What the ledger holds of an object of the grant's organization, to copy it. */
export async function findStoredRow(
  grant: Grant,
  key: ObjectKey,
  tx: Executor = executor(),
): Promise<{ bytes: number; sha256: string; mediaType: string } | null> {
  return oneOrNull(
    tx
      .select({
        bytes: storedObjects.bytes,
        sha256: storedObjects.sha256,
        mediaType: storedObjects.mediaType,
      })
      .from(storedObjects)
      .where(
        unscoped(
          storedObjects,
          eq(storedObjects.organizationId, grant.organizationId),
          eq(storedObjects.key, key),
        ),
      )
      .limit(1),
  );
}

/**
 * An unreferenced upload presigned less than `windowSeconds` ago by the database's clock.
 * The ledger is every organization's, so its own column filters it.
 */
export async function findUploadRow(
  grant: Grant,
  key: ObjectKey,
  purpose: string,
  windowSeconds: number,
  tx: Executor = executor(),
): Promise<{ bytes: number; sha256: string; mediaType: string } | null> {
  return oneOrNull(
    tx
      .select({
        bytes: storedObjects.bytes,
        sha256: storedObjects.sha256,
        mediaType: storedObjects.mediaType,
      })
      .from(storedObjects)
      .where(
        unscoped(
          storedObjects,
          eq(storedObjects.organizationId, grant.organizationId),
          eq(storedObjects.key, key),
          eq(storedObjects.purpose, purpose),
          sql`${storedObjects.storedAt} > now() - make_interval(secs => ${windowSeconds})`,
          unreferenced(),
        ),
      )
      .limit(1),
  );
}

/** One `NOT EXISTS` per registered object column. */
function unreferenced(): SQL {
  const clauses = OBJECT_COLUMNS.map(
    ({ table, column }) =>
      sql`not exists (select 1 from ${table} where ${column} = ${storedObjects.key})`,
  );
  return clauses.length === 0 ? sql`true` : sql.join(clauses, sql` and `);
}

/**
 * Unreferenced objects past the grace by the database's clock, oldest first, resuming
 * after `after`, and failed fewer than `maxAttempts` times.
 */
export async function sweepCandidates(
  graceSeconds: number,
  maxAttempts: number,
  after: { storedAt: string; key: string } | null,
  batchSize: number,
  tx: Executor = executor(),
): Promise<{ key: ObjectKey; storedAt: string; sweepAttempts: number }[]> {
  return tx
    .select({
      key: storedObjects.key,
      // As text: a Date would round the microseconds the next batch resumes after.
      storedAt: sql<string>`${storedObjects.storedAt}::text`,
      sweepAttempts: storedObjects.sweepAttempts,
    })
    .from(storedObjects)
    .where(
      crossTenant(
        "storage-sweep",
        and(
          sql`${storedObjects.storedAt} < now() - make_interval(secs => ${graceSeconds})`,
          sql`${storedObjects.sweepAttempts} < ${maxAttempts}`,
          after
            ? sql`(${storedObjects.storedAt}, ${storedObjects.key}) > (${after.storedAt}::timestamptz, ${after.key})`
            : undefined,
          unreferenced(),
        ),
      ),
    )
    .orderBy(...oldestFirst(storedObjects.storedAt, storedObjects.key))
    .limit(batchSize);
}

/** Kept if a row has named the key since. The key's `RESTRICT` holds it too. */
export async function deleteStoredObject(key: ObjectKey, tx: Executor = executor()): Promise<void> {
  await tx
    .delete(storedObjects)
    .where(crossTenant("storage-sweep", and(eq(storedObjects.key, key), unreferenced())));
}

/** Answers the failure count after this one. */
export async function countSweepFailure(
  key: ObjectKey,
  tx: Executor = executor(),
): Promise<number> {
  const [row] = await tx
    .update(storedObjects)
    .set({ sweepAttempts: sql`${storedObjects.sweepAttempts} + 1` })
    .where(crossTenant("storage-sweep", eq(storedObjects.key, key)))
    .returning({ attempts: storedObjects.sweepAttempts });
  return row?.attempts ?? 0;
}
