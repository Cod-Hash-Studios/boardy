import { type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/*
 * A row's time is judged by the clock that wrote it. A time the database
 * wrote is judged here by its clock, never by the process's, which may skew.
 * A time the application wrote is judged against the caller's `now`.
 */

export type Age = { days: number } | { hours: number } | { seconds: number };

function intervalOf(age: Age): SQL {
  if ("days" in age) return sql`make_interval(days => ${age.days})`;
  if ("hours" in age) return sql`make_interval(hours => ${age.hours})`;
  return sql`make_interval(secs => ${age.seconds})`;
}

/** By the database's clock. */
export function olderThan(time: AnyPgColumn, age: Age): SQL {
  return sql`${time} < now() - ${intervalOf(age)}`;
}

/** Whether a database-written expiry has come, by the database's clock. */
export function hasPassed(time: AnyPgColumn): SQL {
  return sql`${time} <= now()`;
}

/** An expiry `age` from now by the database's clock, for `hasPassed()`. */
export function fromNow(age: Age): SQL {
  return sql`now() + ${intervalOf(age)}`;
}
