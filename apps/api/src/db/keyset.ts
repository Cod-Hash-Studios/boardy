import { asc, type ColumnBaseConfig, desc, type SQL, sql } from "drizzle-orm";
import type { PgBigInt53BuilderInitial, PgColumn } from "drizzle-orm/pg-core";

/** Drizzle's mark of a column generated always as identity. */
type GeneratedAlways = Exclude<PgColumn["_"]["identity"], undefined | "byDefault">;

/**
 * A primary key or identity column, the last key of every order by
 * timestamp. Rows of one transaction share `now()`, so without it the order
 * is whatever the plan returns.
 */
export type TieBreak = PgColumn &
  ({ _: { isPrimaryKey: true } } | { _: { identity: GeneratedAlways } });

/** A column filled from a sequence, in write order. */
type SequenceColumn = PgColumn<
  ColumnBaseConfig<PgBigInt53BuilderInitial<string>["_"]["dataType"], "PgBigInt53">
> & { _: { identity: GeneratedAlways } };

type TimeOrder = [at: PgColumn | SQL, ...then: (PgColumn | SQL)[], tieBreak: TieBreak];

/**
 * The one way to order by a timestamp, newest first, ending on a tie-break:
 * `.orderBy(...latestFirst(member.createdAt, member.id))`.
 */
export function latestFirst(...keys: TimeOrder): SQL[] {
  return keys.map((key) => desc(key));
}

/** `latestFirst`, the other way. */
export function oldestFirst(...keys: TimeOrder): SQL[] {
  return keys.map((key) => asc(key));
}

/**
 * A time-ordered list's order and cursor condition: timestamp, then sequence.
 * The sequence makes the order total and follows write order, where a random
 * id would shuffle ties. So no row shows on two pages or none.
 *
 * Both keys travel as text, which keeps the microseconds a `Date` would lose,
 * and binds as strings, which postgres-js accepts in a raw fragment.
 */
export function byTime(at: PgColumn, sequence: SequenceColumn, order: "newest" | "oldest") {
  const newest = order === "newest";
  return {
    /** Selected beside each row, for `positionOf`. */
    keys: {
      at: sql<string>`${at}::text`,
      sequence: sql<string>`${sequence}::text`,
    },
    orderBy: (newest ? latestFirst : oldestFirst)(at, sequence as TieBreak),
    /** No condition for the first page. */
    after(position: string[] | null): SQL | undefined {
      if (!position) return undefined;
      const [time, rank] = position;
      return newest
        ? sql`(${at}, ${sequence}) < (${time}::timestamptz, ${rank}::bigint)`
        : sql`(${at}, ${sequence}) > (${time}::timestamptz, ${rank}::bigint)`;
    },
  };
}

export function newestFirst(at: PgColumn, sequence: SequenceColumn) {
  return byTime(at, sequence, "newest");
}

export function positionOf(keys: { at: string; sequence: string }): string[] {
  return [keys.at, keys.sequence];
}
