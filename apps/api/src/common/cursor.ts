import type { API_ROUTES, CursorPage } from "@app/types";
import { daysInMonth } from "@app/types";
import { invalidCursor } from "./errors";

/**
 * Opaque list cursors. A cursor holds its list, the last row's position and
 * the first page's filters, so another list or other filters refuse it.
 *
 * Timestamps stay as Postgres's text, to the microsecond. A `Date` keeps only
 * milliseconds and would skip rows written within the same millisecond.
 */

/** A list, named by its operation in `API_ROUTES`. */
export type ListName = keyof typeof API_ROUTES & `GET ${string}`;

interface CursorBody {
  /** The list that wrote it. */
  l: string;
  /** The last row's sort keys, in order. */
  p: string[];
  /** The first page's filters, as `filtersKey` writes them. */
  f: string;
}

/**
 * The filters as one stable string: keys in code-point order, which no
 * locale changes, absent ones left out. Values come parsed, so one meaning
 * has one spelling.
 */
export function filtersKey(filters: Record<string, unknown>): string {
  const entries = Object.entries(filters)
    .filter(([, value]) => value !== undefined && value !== null)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(entries);
}

export function encodeCursor(
  list: ListName,
  position: string[],
  filters: Record<string, unknown>,
): string {
  const body: CursorBody = { l: list, p: position, f: filtersKey(filters) };
  return Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
}

/** Each sort key's kind, checked before it reaches SQL. */
export type PositionKind = "timestamp" | "integer";

const TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?[+-](\d{2})(?::(\d{2}))?$/;

/** Postgres's `bigint` maximum, the type of every sequence. */
const BIGINT_MAX = 2n ** 63n - 1n;

/** Whether Postgres would accept `part`, so a 30 February is refused here rather than failing in SQL. */
const POSITION_PARSERS: Record<PositionKind, (part: string) => boolean> = {
  // `timestamptz::text` under the ISO date style: `2026-10-19 14:30:00.123456+00`.
  timestamp: (part) => {
    const fields = TIMESTAMP.exec(part)
      ?.slice(1)
      .map((field) => Number(field ?? 0));
    if (!fields) return false;
    const [year, month, day, hour, minute, second, offsetHours, offsetMinutes] = fields as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    return (
      year >= 1 &&
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= daysInMonth(year, month) &&
      hour <= 23 &&
      minute <= 59 &&
      second <= 59 &&
      offsetHours <= 15 &&
      offsetMinutes <= 59
    );
  },
  integer: (part) => /^\d{1,19}$/.test(part) && BigInt(part) <= BIGINT_MAX,
};

/** A list read by time: its timestamp, then its sequence. */
export const BY_TIME: PositionKind[] = ["timestamp", "integer"];

const NOT_THIS_LIST = "This cursor was not written by this list: start again from the first page";

/**
 * The cursor's position, or `null` for the first page. Refuses with
 * `INVALID_CURSOR` a cursor from another list, with bad keys, or for other filters.
 */
export function decodeCursor(
  cursor: string | undefined,
  list: ListName,
  filters: Record<string, unknown>,
  kinds: PositionKind[],
): string[] | null {
  if (cursor === undefined) return null;
  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw invalidCursor(NOT_THIS_LIST);
  }
  const { l, p, f } = (body ?? {}) as Partial<CursorBody>;
  const shaped =
    Array.isArray(p) &&
    p.length === kinds.length &&
    p.every((part, index) => {
      const kind = kinds[index];
      return typeof part === "string" && kind !== undefined && POSITION_PARSERS[kind](part);
    });
  if (l !== list || !shaped || typeof f !== "string") throw invalidCursor(NOT_THIS_LIST);
  if (f !== filtersKey(filters)) {
    throw invalidCursor(
      "This cursor belongs to the same list with other filters: send those, or start again from the first page",
    );
  }
  return p;
}

/** A page from rows read one past the limit, so the extra row says whether a next cursor exists. */
export function pageFrom<Row, Entry>(
  rows: Row[],
  {
    list,
    limit,
    filters,
    positionOf,
    map,
  }: {
    list: ListName;
    limit: number;
    filters: Record<string, unknown>;
    positionOf: (row: Row) => string[];
    map: (row: Row) => Entry;
  },
): CursorPage<Entry> {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(map),
    nextCursor: rows.length > limit && last ? encodeCursor(list, positionOf(last), filters) : null,
  };
}
