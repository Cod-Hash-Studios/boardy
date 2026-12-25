import type { StatsPlatform } from "@app/types/modules/stats/enums";
import { SECOND } from "@app/utils/time";
import { and, eq, gte, inArray, isNull, lt, lte, min, or, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { rawRows } from "../../../db/returning";
import { member, organization, user } from "../../../db/schema/auth";
import { crossTenant, type Executor, executor, unscoped } from "../../../db/tenant";
import { statsActivityDays, statsDaily } from "../schema";
import { keptFrom, todayIn } from "./collection";

/**
 * The visitor half reads `stats_daily`. The person half reads accounts, memberships and
 * days of activity.
 */

declare module "../../../db/tenant" {
  interface CrossTenantReasons {
    "stats-numbers": {
      kind: "platform";
      why: "the statistics a platform admin reads count every organization's accounts, memberships and days of use, as counts, never a row's content";
    };
  }
}

/** `from` is included, `to` is not. */
interface Bounds {
  from: Date;
  to: Date;
}

/** A day's distinct visitors summed, by what a stage reads. */
export interface VisitorRow {
  current: boolean;
  platform: StatsPlatform;
  channel: string | null;
  entry: string;
  pattern: string;
  stage: string | null;
  visitors: number;
}

/**
 * Days from `previousFrom` to `to`, a row `current` when its day is `from` or after.
 * Only the rows a stage reads: a landing (pattern equal to entry), a view of `pages`,
 * an event of `events`.
 */
export async function visitorRows(
  days: { previousFrom: string; from: string; to: string },
  pages: readonly string[],
  events: readonly string[],
  tx: Executor = executor(),
): Promise<VisitorRow[]> {
  const read: SQL[] = [eq(statsDaily.pattern, statsDaily.entry)];
  if (pages.length > 0) read.push(inArray(statsDaily.pattern, [...pages]));
  const views = and(isNull(statsDaily.stage), or(...read));
  const named = events.length > 0 ? inArray(statsDaily.stage, [...events]) : undefined;
  const current = sql<boolean>`${statsDaily.day} >= ${days.from}`;
  const channel = sql<string | null>`coalesce(${statsDaily.utmSource}, ${statsDaily.referrerHost})`;
  const rows = await tx
    .select({
      current,
      platform: statsDaily.platform,
      channel,
      entry: statsDaily.entry,
      pattern: statsDaily.pattern,
      stage: statsDaily.stage,
      visitors: sql<number>`sum(${statsDaily.visitors})::int`,
    })
    .from(statsDaily)
    .where(
      unscoped(
        statsDaily,
        gte(statsDaily.day, days.previousFrom),
        lte(statsDaily.day, days.to),
        named ? or(views, named) : views,
      ),
    )
    // By position: `current` binds its day, and a second binding would be another expression.
    .groupBy(sql.raw("1, 2, 3, 4, 5, 6"));
  return rows.map((row) => ({ ...row, visitors: Number(row.visitors) }));
}

/**
 * A signup is a non-guest account created within the bounds. Guests are left out because
 * the cleanup erases them, which would shrink a past period at the next read. A guest who
 * links later counts on the day it began, from the day it links.
 */
const signedUpWithin = (bounds: Bounds) =>
  crossTenant(
    "stats-numbers",
    gte(user.createdAt, bounds.from),
    lt(user.createdAt, bounds.to),
    eq(user.isAnonymous, false),
  );

/**
 * Every figure counted from person or organization rows leaves guests out, for the same
 * reason as `signedUpWithin()`. Visitors and events, which no person row feeds, keep them.
 */
const noGuest = (personId: SQL | AnyPgColumn): SQL =>
  sql`exists (select 1 from ${user} g where g.id = ${personId} and not g.is_anonymous)`;

const keptByAPerson = (organizationId: SQL | typeof organization.id): SQL =>
  sql`exists (select 1 from ${member} m join ${user} g on g.id = m.user_id
    where m.organization_id = ${organizationId} and not g.is_anonymous)`;

export async function personsAmong(
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await tx
    .select({ id: user.id })
    .from(user)
    .where(
      crossTenant("stats-numbers", sql`${user.id} in ${idsIn(ids)}`, eq(user.isAnonymous, false)),
    );
  return new Set(rows.map((row) => row.id));
}

export async function signedUpIds(bounds: Bounds, tx: Executor = executor()): Promise<string[]> {
  const rows = await tx.select({ id: user.id }).from(user).where(signedUpWithin(bounds));
  return rows.map((row) => row.id);
}

/** The template's onboarding: a first membership created within the bounds. */
export async function onboardedIds(bounds: Bounds, tx: Executor = executor()): Promise<string[]> {
  const first = min(member.createdAt);
  const rows = await tx
    .select({ id: member.userId })
    .from(member)
    .where(crossTenant("stats-numbers", noGuest(member.userId)))
    .groupBy(member.userId)
    // An aggregate has no column encoder, so each instant is bound as the column binds it.
    .having(
      and(
        gte(first, sql.param(bounds.from, member.createdAt)),
        lt(first, sql.param(bounds.to, member.createdAt)),
      ),
    );
  return rows.map((row) => row.id);
}

/** One JSON parameter, because a window's ids could exceed Postgres's parameter limit. */
const idsIn = (ids: readonly string[]): SQL =>
  sql`(select value::uuid from json_array_elements_text(${JSON.stringify(ids)}::json))`;

/** The web wins a tie (the enum's order). A person with no day of activity is absent. */
export async function firstPlatforms(
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<Map<string, StatsPlatform>> {
  if (ids.length === 0) return new Map();
  const rows = rawRows<{ id: string; platform: StatsPlatform }>(
    await tx.execute(sql`
      select distinct on (person_id) person_id::text as id, platform::text as platform
      from ${statsActivityDays}
      where ${crossTenant("stats-numbers", sql`person_id in ${idsIn(ids)}`)}
      -- The column, not the output's text of the same name: the enum orders web first.
      order by person_id, day, ${statsActivityDays.platform}`),
  );
  return new Map(rows.map((row) => [row.id, row.platform]));
}

/** Not deleted since, and with a non-guest member. */
export async function organizationsCreated(
  bounds: Bounds,
  tx: Executor = executor(),
): Promise<number> {
  return tx.$count(
    organization,
    crossTenant(
      "stats-numbers",
      gte(organization.createdAt, bounds.from),
      lt(organization.createdAt, bounds.to),
      isNull(organization.deletedAt),
      keptByAPerson(organization.id),
    ),
  );
}

/** Live organizations with a non-guest member active from `from` to `to`. */
export async function organizationsActive(
  from: string,
  to: string,
  tx: Executor = executor(),
): Promise<number> {
  const rows = await tx
    .select({ count: sql<number>`count(distinct ${member.organizationId})::int` })
    .from(member)
    .innerJoin(statsActivityDays, eq(statsActivityDays.personId, member.userId))
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(
      crossTenant(
        "stats-numbers",
        gte(statsActivityDays.day, from),
        lte(statsActivityDays.day, to),
        isNull(organization.deletedAt),
        noGuest(member.userId),
      ),
    );
  return Number(rows[0]?.count ?? 0);
}

export async function personsActive(
  from: string,
  to: string,
  tx: Executor = executor(),
): Promise<number> {
  const rows = await tx
    .select({ count: sql<number>`count(distinct ${statsActivityDays.personId})::int` })
    .from(statsActivityDays)
    .where(
      crossTenant(
        "stats-numbers",
        gte(statsActivityDays.day, from),
        lte(statsActivityDays.day, to),
        noGuest(statsActivityDays.personId),
      ),
    );
  return Number(rows[0]?.count ?? 0);
}

/** Non-guests active in `before` and on no day of `after`. */
export async function personsLapsed(
  before: { from: string; to: string },
  after: { from: string; to: string },
  tx: Executor = executor(),
): Promise<number> {
  const rows = rawRows<{ count: number }>(
    await tx.execute(sql`
      select count(distinct a.person_id)::int as count from ${statsActivityDays} a
      where ${crossTenant("stats-numbers", sql`a.day between ${before.from}::date and ${before.to}::date`)}
        and ${noGuest(sql`a.person_id`)}
        and not exists (
          select 1 from ${statsActivityDays} b
          where b.person_id = a.person_id and b.day between ${after.from}::date and ${after.to}::date)`),
  );
  return Number(rows[0]?.count ?? 0);
}

/** Blocks of 7 days from `from`, by the account's creation day in `zone`. */
const blockOfSignUp = (from: string, zone: string): SQL<number> =>
  sql<number>`(((timezone(${zone}, ${user.createdAt}))::date - ${from}::date) / 7)::int`;

/** Each signup block's size, and its persons active in each block up to `to`. */
export async function cohortRows(
  days: { from: string; to: string },
  bounds: Bounds,
  zone: string,
  tx: Executor = executor(),
): Promise<{
  sizes: { block: number; persons: number }[];
  active: { block: number; week: number; persons: number }[];
}> {
  const block = blockOfSignUp(days.from, zone);
  const created = signedUpWithin(bounds);
  const sizes = await tx
    .select({ block, persons: sql<number>`count(*)::int` })
    .from(user)
    .where(created)
    .groupBy(sql.raw("1"));
  const week = sql<number>`((${statsActivityDays.day} - ${days.from}::date) / 7)::int`;
  const active = await tx
    .select({ block, week, persons: sql<number>`count(distinct ${user.id})::int` })
    .from(user)
    .innerJoin(
      statsActivityDays,
      and(
        eq(statsActivityDays.personId, user.id),
        gte(statsActivityDays.day, days.from),
        lte(statsActivityDays.day, days.to),
      ),
    )
    .where(created)
    .groupBy(sql.raw("1, 2"));
  return {
    sizes: sizes.map((row) => ({ block: Number(row.block), persons: Number(row.persons) })),
    active: active.map((row) => ({
      block: Number(row.block),
      week: Number(row.week),
      persons: Number(row.persons),
    })),
  };
}

/** By the database's clock (`keptFrom()`). */
export async function firstKeptDay(
  zone: string,
  months: number,
  tx: Executor = executor(),
): Promise<string> {
  const rows = rawRows<{ day: string }>(
    await tx.execute(sql`select (${keptFrom(zone, months)})::text as day`),
  );
  return rows[0]?.day ?? "";
}

/** By the database's clock, as `YYYY-MM-DD`. */
export async function reportingToday(zone: string, tx: Executor = executor()): Promise<string> {
  const rows = rawRows<{ day: string }>(
    await tx.execute(sql`select (${todayIn(zone)})::text as day`),
  );
  return rows[0]?.day ?? "";
}

/** Not deleted, and with a non-guest member. */
export async function liveOrganizationsAmong(
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<number> {
  if (ids.length === 0) return 0;
  return tx.$count(
    organization,
    crossTenant(
      "stats-numbers",
      sql`${organization.id} in ${idsIn(ids)}`,
      isNull(organization.deletedAt),
      keptByAPerson(organization.id),
    ),
  );
}

/** The end of a window the monitor asks for. */
export async function databaseNow(tx: Executor = executor()): Promise<Date> {
  const rows = rawRows<{ seconds: number | string }>(
    await tx.execute(sql`select extract(epoch from now())::float8 as seconds`),
  );
  return new Date(Math.round(Number(rows[0]?.seconds) * SECOND));
}
