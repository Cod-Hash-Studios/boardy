import { describe, expect, it } from "bun:test";
import type { ApiError } from "@app/types";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { errorHandler } from "../../../src/common/error-handler";
import { withTransaction } from "../../../src/db/tenant";
import { expectError } from "../../helpers/assertions";
import { db, ownerConnection, whileLocked } from "../../helpers/db";
import { GET } from "../../helpers/request";

/** Raised by the database itself, so the test covers where the SQLSTATE sits once Drizzle wraps the error. */
const app = new Hono();
app.onError(errorHandler);

const raise = (sqlstate: string) =>
  db.execute(
    sql.raw(
      `do $raise$ begin raise exception 'provoked ${sqlstate}' using errcode = '${sqlstate}'; end $raise$`,
    ),
  );

app.get("/raise/:sqlstate", async (c) => {
  await raise(c.req.param("sqlstate"));
  return new Response("unreachable");
});

describe("database contention", () => {
  for (const [sqlstate, name] of [
    ["40P01", "a deadlock"],
    ["55P03", "a lock wait past lock_timeout"],
    ["40001", "a serialization failure"],
  ] as const) {
    it(`answers ${name} 503 with Retry-After`, async () => {
      const response = await app.request(`/raise/${sqlstate}`);
      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe("1");
      const json = (await response.json()) as ApiError;
      expectError(json, "SERVICE_UNAVAILABLE");
      expect(JSON.stringify(json)).not.toContain("provoked");
    });
  }

  it("keeps a statement timeout a 500: the same statement would time out again", async () => {
    const { status, json } = await GET<ApiError>(app, "/raise/57014");
    expect(status).toBe(500);
    expectError(json, "INTERNAL_ERROR");
  });

  describe("on a real server", () => {
    it("runs the application's pool with a lock_timeout below its statement_timeout", async () => {
      const [lock] = await db.execute<{ lock_timeout: string }>(sql`show lock_timeout`);
      const [statement] = await db.execute<{ statement_timeout: string }>(
        sql`show statement_timeout`,
      );
      expect(lock?.lock_timeout).toBe("10s");
      expect(statement?.statement_timeout).toBe("30s");
    });

    it("answers 503 a lock another session holds past lock_timeout", async () => {
      const owner = ownerConnection();
      await owner`create table if not exists contention_probe (id integer)`;
      const local = new Hono();
      local.onError(errorHandler);
      local.get("/", async () => {
        await withTransaction(async (tx) => {
          // Long enough for the wait to be seen, short of the test's timeout.
          await tx.execute(sql`set local lock_timeout = '1s'`);
          await tx.execute(sql`lock table contention_probe in access exclusive mode`);
        });
        return new Response("unreachable");
      });
      try {
        // The request times out on the lock while it is still held.
        let asked: Promise<Response> | undefined;
        const response = await whileLocked(
          (tx) => tx`lock table contention_probe in access exclusive mode`,
          () => {
            asked = Promise.resolve(local.request("/"));
            return asked;
          },
          { waiters: 1, meanwhile: async () => asked },
        );
        expect(response.status).toBe(503);
        expect(response.headers.get("retry-after")).toBe("1");
      } finally {
        await owner`drop table if exists contention_probe`;
        await owner.end();
      }
    });
  });
});
