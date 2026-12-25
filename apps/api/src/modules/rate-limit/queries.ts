import { inArray, sql } from "drizzle-orm";
import { type Age, olderThan } from "../../db/age";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../db/batch";
import { one, rawRows } from "../../db/returning";
import { type Executor, executor, unscoped } from "../../db/tenant";
import { throttle, throttleBucket } from "./schema";

/**
 * A fixed window on the database clock, so host clock skew cannot stretch it.
 * Spend it before the work's transaction opens: inside one, the counter's row
 * stays locked and every other hit on the key waits.
 */
export async function countHit(
  key: string,
  windowSeconds: number,
  amount = 1,
  tx: Executor = executor(),
): Promise<{ count: number; retryAfterSeconds: number }> {
  return one(
    tx
      .insert(throttle)
      // `now()`, not `new Date()`: the window must start on the clock it is compared on.
      .values({ key, count: amount, windowStart: sql`now()` })
      .onConflictDoUpdate({
        target: throttle.key,
        set: {
          count: sql`case when ${throttle.windowStart} < now() - make_interval(secs => ${windowSeconds}) then ${amount}::int else ${throttle.count} + ${amount}::int end`,
          windowStart: sql`case when ${throttle.windowStart} < now() - make_interval(secs => ${windowSeconds}) then now() else ${throttle.windowStart} end`,
        },
      })
      .returning({
        count: throttle.count,
        /**
         * Computed in the database, so host clock skew stays out of `Retry-After`.
         * `greatest(1, …)` avoids a `Retry-After: 0` that invites an instant retry.
         */
        retryAfterSeconds: sql<number>`greatest(1, least(
        ${windowSeconds},
        ceil(extract(epoch from (${throttle.windowStart} + make_interval(secs => ${windowSeconds})) - now()))
      ))::int`,
      }),
    "an upsert answers its row",
  );
}

/** A bucket as one statement spends it: its key, what it holds at most, its refill a second. */
export interface Bucket {
  key: string;
  capacity: number;
  perSecond: number;
}

/**
 * Inserts each bucket full unless it exists: a statement of its own, committed before the lock,
 * since the CTEs of one statement share one snapshot and would not lock a row inserted beside them.
 */
export async function fillMissingBuckets(
  buckets: readonly Bucket[],
  tx: Executor = executor(),
): Promise<void> {
  await tx
    .insert(throttleBucket)
    .values(
      buckets.map((bucket) => ({
        key: bucket.key,
        tokens: bucket.capacity,
        refilledAt: sql`now()`,
      })),
    )
    .onConflictDoNothing({ target: throttleBucket.key });
}

/**
 * Spends one token of every bucket, or of none: the rows locked in the order of their keys, each
 * refilled from its last write (`greatest(now(), refilled_at)`: a statement that waited on the lock
 * began before the write it waited for), and one update guarded by the emptiest. Refused, answers
 * the seconds until the emptiest holds one, and its key. On the database's clock.
 */
export async function spendTogether(
  buckets: readonly Bucket[],
  tx: Executor = executor(),
): Promise<{ spent: boolean; emptiest: string; waitSeconds: number }> {
  const rules = sql.join(
    buckets.map(
      (bucket) =>
        sql`(${bucket.key}::text, ${bucket.capacity}::double precision, ${bucket.perSecond}::double precision)`,
    ),
    sql`, `,
  );
  const keys = sql.join(
    buckets.map((bucket) => sql`${bucket.key}`),
    sql`, `,
  );
  const [row] = rawRows<{ spent: number; emptiest: string; wait: number }>(
    await tx.execute(sql`
      with rules(key, capacity, per_second) as (values ${rules}),
      locked as (
        select key, tokens, refilled_at from throttle_bucket
        where key in (${keys}) order by key for update
      ),
      refilled as (
        select l.key, r.per_second,
          least(r.capacity, l.tokens + r.per_second * extract(epoch from greatest(now(), l.refilled_at) - l.refilled_at)) as tokens,
          greatest(now(), l.refilled_at) as at
        from locked l join rules r on r.key = l.key
      ),
      spent as (
        update throttle_bucket b set tokens = f.tokens - 1, refilled_at = f.at
        from refilled f
        where b.key = f.key
          and (select count(*) from refilled) = ${buckets.length}
          and (select min(tokens) from refilled) >= 1
        returning b.key
      ),
      emptiest as (select key, tokens, per_second from refilled order by tokens, key limit 1)
      select (select count(*) from spent)::int as spent,
        coalesce((select key from emptiest), '') as emptiest,
        coalesce((select greatest(1, ceil((1 - tokens) / per_second))::int from emptiest), 1) as wait
    `),
  );
  return {
    spent: (row?.spent ?? 0) > 0,
    emptiest: row?.emptiest ?? "",
    waitSeconds: row?.wait ?? 1,
  };
}

export function deleteBucketsUntouchedSince(age: Age, options: BatchOptions = {}): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteBucketsUntouchedSince",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(throttleBucket)
        .where(
          unscoped(
            throttleBucket,
            inArray(
              throttleBucket.key,
              tx
                .select({ key: throttleBucket.key })
                .from(throttleBucket)
                .where(olderThan(throttleBucket.refilledAt, age))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ key: throttleBucket.key }),
  }).then(rowsRead);
}

/** Raises each counter to at least `limit`, so every hit is refused until its window resets. */
export async function fillWindows(
  keys: readonly string[],
  limit: number,
  windowSeconds: number,
  tx: Executor = executor(),
): Promise<void> {
  if (keys.length === 0) return;
  const reset = sql`${throttle.windowStart} < now() - make_interval(secs => ${windowSeconds})`;
  await tx
    .insert(throttle)
    .values(keys.map((key) => ({ key, count: limit, windowStart: sql`now()` })))
    .onConflictDoUpdate({
      target: throttle.key,
      set: {
        count: sql`case when ${reset} then ${limit} else greatest(${throttle.count}, ${limit}) end`,
        windowStart: sql`case when ${reset} then now() else ${throttle.windowStart} end`,
      },
    });
}

export function deleteThrottlesOlderThan(age: Age, options: BatchOptions = {}): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteThrottlesOlderThan",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(throttle)
        .where(
          unscoped(
            throttle,
            inArray(
              throttle.key,
              tx
                .select({ key: throttle.key })
                .from(throttle)
                .where(olderThan(throttle.windowStart, age))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ key: throttle.key }),
  }).then(rowsRead);
}
