import { describe, expect, it } from "bun:test";
import fc from "fast-check";
import {
  BY_TIME,
  decodeCursor,
  encodeCursor,
  filtersKey,
  pageFrom,
} from "../../../src/common/cursor";
import { AppError } from "../../../src/common/errors";

const position = ["2026-10-19 14:30:00.123456+00", "42"];
const LIST = "GET /api/v1/audit";

function refusal(run: () => unknown): AppError {
  try {
    run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("a cursor", () => {
  it("reads back the position it was written with, for the same filters", () => {
    const cursor = encodeCursor(LIST, position, { mine: true, status: undefined });
    expect(decodeCursor(cursor, LIST, { status: undefined, mine: true }, BY_TIME)).toEqual(
      position,
    );
  });

  it("is the first page when absent", () => {
    expect(decodeCursor(undefined, LIST, {}, BY_TIME)).toBeNull();
  });

  it("is refused for other filters", () => {
    const cursor = encodeCursor(LIST, position, { mine: true });
    const error = refusal(() => decodeCursor(cursor, LIST, { mine: false }, BY_TIME));
    expect(error.code).toBe("INVALID_CURSOR");
    expect(error.statusCode).toBe(400);
  });

  it("is refused when its keys are not the list's sort", () => {
    const wrongShape = encodeCursor(LIST, ["yesterday", "42"], {});
    expect(refusal(() => decodeCursor(wrongShape, LIST, {}, BY_TIME)).code).toBe("INVALID_CURSOR");
    const tooShort = encodeCursor(LIST, ["42"], {});
    expect(refusal(() => decodeCursor(tooShort, LIST, {}, BY_TIME)).code).toBe("INVALID_CURSOR");
  });

  it("is refused by another list, whose sort and filters it may share", () => {
    const cursor = encodeCursor(LIST, position, {});
    expect(refusal(() => decodeCursor(cursor, "GET /api/v1/me", {}, BY_TIME)).code).toBe(
      "INVALID_CURSOR",
    );
  });

  it("is refused when a key is no value Postgres takes for its type", () => {
    // Each out of its type's range: Postgres would answer 22008 or 22003, a 500.
    for (const keys of [
      ["2026-13-01 00:00:00+00", "42"],
      ["2026-02-30 00:00:00+00", "42"],
      ["2025-02-29 00:00:00+00", "42"],
      ["2026-10-19 24:00:00+00", "42"],
      ["2026-10-19 14:60:00+00", "42"],
      ["2026-10-19 14:30:00+16", "42"],
      ["2026-10-19 14:30:00+00", "9223372036854775808"],
    ])
      expect(
        refusal(() => decodeCursor(encodeCursor(LIST, keys, {}), LIST, {}, BY_TIME)).code,
      ).toBe("INVALID_CURSOR");
    const edge = ["2024-02-29 23:59:59.999999-12:30", "9223372036854775807"];
    expect(decodeCursor(encodeCursor(LIST, edge, {}), LIST, {}, BY_TIME)).toEqual(edge);
  });

  it("refuses, never throws otherwise, whatever string it is given", () => {
    fc.assert(
      fc.property(fc.string(), (garbage) => {
        try {
          const read = decodeCursor(garbage, LIST, {}, BY_TIME);
          // Only a well-formed position reaches SQL.
          expect(read).toHaveLength(2);
        } catch (error) {
          expect(error).toBeInstanceOf(AppError);
        }
      }),
      { numRuns: 2_000 },
    );
  });

  it("keys its filters whatever their order, without the absent ones", () => {
    expect(filtersKey({ b: 1, a: undefined, c: null, d: "x" })).toBe(filtersKey({ d: "x", b: 1 }));
  });
});

describe("pageFrom", () => {
  const rows = [1, 2, 3].map((n) => ({ n, keys: [`2026-10-19 14:30:0${n}+00`, String(n)] }));

  it("answers a cursor after the last row when another follows", () => {
    const page = pageFrom(rows, {
      list: LIST,
      limit: 2,
      filters: {},
      positionOf: (row) => row.keys,
      map: (row) => row.n,
    });
    expect(page.items).toEqual([1, 2]);
    expect(decodeCursor(page.nextCursor ?? undefined, LIST, {}, BY_TIME)).toEqual(
      rows[1]?.keys ?? [],
    );
  });

  it("answers no cursor on the last page", () => {
    const page = pageFrom(rows, {
      list: LIST,
      limit: 3,
      filters: {},
      positionOf: (row) => row.keys,
      map: (row) => row.n,
    });
    expect(page).toEqual({ items: [1, 2, 3], nextCursor: null });
  });
});
