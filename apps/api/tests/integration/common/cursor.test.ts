import { describe, expect, it } from "bun:test";
import { sql } from "drizzle-orm";
import fc from "fast-check";
import { BY_TIME, decodeCursor, encodeCursor } from "../../../src/common/cursor";
import { rawRows } from "../../../src/db/returning";
import { db } from "../../helpers/db";

/** A position the cursor accepts must be one Postgres takes, so a forged cursor is a 400, never a 500. */
describe("a cursor's position", () => {
  it("pages only from a position Postgres takes, whatever the cursor says", async () => {
    // Each field is drawn around its range's edges, where Postgres raises 22008 or 22003.
    const field = (max: number, width: number) =>
      fc
        .oneof(fc.integer({ min: 0, max: max + 2 }), fc.constantFrom(0, max - 1, max, max + 1))
        .map((n) => String(n).padStart(width, "0"));
    const timestamp = fc
      .tuple(
        fc.constantFrom("0000", "0001", "2024", "2025", "9999"),
        field(12, 2),
        field(31, 2),
        field(23, 2),
        field(59, 2),
        field(59, 2),
        fc.constantFrom("+", "-"),
        field(15, 2),
        fc.option(field(59, 2)),
      )
      .map(
        ([y, mo, d, h, mi, s, sign, oh, om]) =>
          `${y}-${mo}-${d} ${h}:${mi}:${s}.5${sign}${oh}${om === null ? "" : `:${om}`}`,
      );
    const sequence = fc
      .bigInt({ min: 2n ** 63n - 3n, max: 2n ** 63n + 3n })
      .map((n) => String(n))
      .chain((edge) => fc.constantFrom(edge, "1", "9999999999999999999"));
    const list = "GET /api/v1/audit";
    await fc.assert(
      fc.asyncProperty(timestamp, sequence, async (at, position) => {
        let accepted: string[] | null = null;
        try {
          accepted = decodeCursor(encodeCursor(list, [at, position], {}), list, {}, BY_TIME);
        } catch {
          return;
        }
        const [row] = rawRows<{ ok: boolean }>(
          await db.execute(
            sql`select ${accepted?.[0]}::timestamptz is not null and ${accepted?.[1]}::bigint > 0 as ok`,
          ),
        );
        expect(row?.ok).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});
