import type { StatsPlatform } from "@app/types/modules/stats/enums";
import { asc, eq, inArray, lt, min, type SQL, sql } from "drizzle-orm";
import { type BatchOptions, batchOptions, drain, rowsRead } from "../../../db/batch";
import { one, rawRows } from "../../../db/returning";
import { type Executor, executor, unscoped } from "../../../db/tenant";
import {
  statsActivityDays,
  statsDaily,
  statsRawEvents,
  statsRawViews,
  statsSalts,
} from "../schema";

/**
 * Every day is the database's `now()` in the reporting zone, so replicas and the maintenance
 * never disagree on a row's day.
 */
export const todayIn = (zone: string): SQL => sql`(timezone(${zone}, now()))::date`;

const dayKey = (day: SQL | string): SQL => sql`hashtextextended('stats-day:' || (${day})::text, 0)`;

/** `months` before today in `zone`. */
export const keptFrom = (zone: string, months: number): SQL =>
  sql`(${todayIn(zone)} - make_interval(months => ${months}))::date`;

/**
 * Writes `candidate` `on conflict do nothing`, then reads the row again, so two first views
 * of a day share whichever committed first. Run in a transaction, which keeps `now()` one
 * instant across both statements.
 */
export async function todaySalt(
  zone: string,
  candidate: string,
  tx: Executor = executor(),
): Promise<{ day: string; salt: string }> {
  // Shared: views write a day side by side, and its rollup waits for them.
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${dayKey(todayIn(zone))})`);
  await tx
    .insert(statsSalts)
    .values({ day: todayIn(zone), salt: candidate })
    .onConflictDoNothing({ target: statsSalts.day });
  return one(
    tx
      .select({ day: statsSalts.day, salt: statsSalts.salt })
      .from(statsSalts)
      .where(unscoped(statsSalts, eq(statsSalts.day, todayIn(zone)))),
    "the salt just written, or the one another replica committed",
  );
}

/** In the order they were first seen. */
export async function visitorsBehind(
  day: string,
  source: string,
  cap: number,
  tx: Executor = executor(),
): Promise<string[]> {
  const rows = await tx
    .select({ visitor: statsRawViews.visitor })
    .from(statsRawViews)
    .where(unscoped(statsRawViews, eq(statsRawViews.day, day), eq(statsRawViews.source, source)))
    .groupBy(statsRawViews.visitor)
    .orderBy(asc(min(statsRawViews.position)))
    .limit(cap);
  return rows.map((row) => row.visitor);
}

export interface RawVisit {
  day: string;
  visitor: string;
  source: string;
  platform: StatsPlatform;
  pattern: string;
  entry: string;
  referrerHost: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
}

export async function insertRawView(values: RawVisit, tx: Executor = executor()): Promise<void> {
  await tx.insert(statsRawViews).values(values);
}

export async function insertRawEvent(
  values: RawVisit & { name: string },
  tx: Executor = executor(),
): Promise<void> {
  await tx.insert(statsRawEvents).values(values);
}

/** Days before today that still hold a salt or a raw row, oldest first. */
export async function pastDays(zone: string, tx: Executor = executor()): Promise<string[]> {
  const rows = rawRows<{ day: string }>(
    await tx.execute(sql`
      select day::text as day from ${statsSalts} where day < ${todayIn(zone)}
      union select day::text from ${statsRawViews} where day < ${todayIn(zone)}
      union select day::text from ${statsRawEvents} where day < ${todayIn(zone)}
      order by day`),
  );
  return rows.map((row) => row.day);
}

/** A day's visitors split by their hash's first hex digit. */
export const STATS_ROLLUP_PARTS = [..."0123456789abcdef"] as const;

/**
 * Counts one part of a day into `stats_daily`, then deletes its raw rows, under the day's
 * lock. A distinct count adds up across disjoint sets of visitors, so the parts sum to one
 * pass. Runs in the caller's transaction, so a part stopped half-way rolls back whole.
 */
export async function rollUpDayPart(day: string, part: string, tx: Executor): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${dayKey(day)})`);
  const grouped = sql.raw(
    "pattern, entry, referrer_host, utm_source, utm_medium, utm_campaign, platform",
  );
  const ofPart = (table: typeof statsRawViews | typeof statsRawEvents) =>
    unscoped(table, eq(table.day, day), sql`left(${table.visitor}, 1) = ${part}`);
  await tx.execute(sql`
    insert into ${statsDaily} (day, ${grouped}, stage, visitors, views)
    select day, ${grouped}, null, count(distinct visitor)::int, count(*)::int
    from ${statsRawViews} where ${ofPart(statsRawViews)}
    group by day, ${grouped}`);
  await tx.execute(sql`
    insert into ${statsDaily} (day, ${grouped}, stage, visitors, views)
    select day, ${grouped}, name, count(distinct visitor)::int, count(*)::int
    from ${statsRawEvents} where ${ofPart(statsRawEvents)}
    group by day, ${grouped}, name`);
  await tx.delete(statsRawViews).where(ofPart(statsRawViews));
  await tx.delete(statsRawEvents).where(ofPart(statsRawEvents));
}

/** Deletes the salt only once the day holds no raw row, under its lock. Answers whether it did. */
export async function deleteSaltOfEmptyDay(day: string, tx: Executor): Promise<boolean> {
  await tx.execute(sql`select pg_advisory_xact_lock(${dayKey(day)})`);
  const left = rawRows<{ n: number }>(
    await tx.execute(sql`
      select (select count(*) from ${statsRawViews} where day = ${day})
        + (select count(*) from ${statsRawEvents} where day = ${day}) as n`),
  );
  if (Number(left[0]?.n ?? 0) > 0) return false;
  await tx.delete(statsSalts).where(unscoped(statsSalts, eq(statsSalts.day, day)));
  return true;
}

export function deleteDailyCountsPastKept(
  zone: string,
  months: number,
  options: BatchOptions = {},
): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteDailyCountsPastKept",
    consumes: true,
    batchSize,
    page: () =>
      tx
        .delete(statsDaily)
        .where(
          unscoped(
            statsDaily,
            inArray(
              statsDaily.id,
              tx
                .select({ id: statsDaily.id })
                .from(statsDaily)
                .where(lt(statsDaily.day, keptFrom(zone, months)))
                .limit(batchSize),
            ),
          ),
        )
        .returning({ id: statsDaily.id }),
  }).then(rowsRead);
}

export function deleteActivityDaysPastKept(
  zone: string,
  months: number,
  options: BatchOptions = {},
): Promise<number> {
  const { tx, batchSize } = batchOptions(options);
  return drain({
    label: "deleteActivityDaysPastKept",
    consumes: true,
    batchSize,
    page: async () =>
      rawRows<{ day: string }>(
        await tx.execute(sql`
          delete from ${statsActivityDays} where ctid in (
            select ctid from ${statsActivityDays}
            where day < ${keptFrom(zone, months)} limit ${batchSize})
          returning day`),
      ),
  }).then(rowsRead);
}

/**
 * One row however often it is written. Answers the database's day, which the process's
 * memo compares with its own.
 */
export async function recordActivityDay(
  personId: string,
  platform: StatsPlatform,
  zone: string,
  tx: Executor = executor(),
): Promise<string> {
  const rows = rawRows<{ day: string }>(
    await tx.execute(sql`
      with written as (
        insert into ${statsActivityDays} (person_id, day, platform)
        values (${personId}, ${todayIn(zone)}, ${platform})
        on conflict do nothing)
      select ${todayIn(zone)}::text as day`),
  );
  return rows[0]?.day ?? "";
}
