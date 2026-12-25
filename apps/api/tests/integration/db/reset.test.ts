import { beforeEach, describe, expect, it } from "bun:test";
import { count, getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { rawRows } from "../../../src/db/returning";
import * as schema from "../../../src/db/schema";
import { JOBS_SCHEMA, startJobs } from "../../../src/integrations/pg-boss";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import { insertTestOrganization, insertTestUser } from "../../helpers/factories";

/** Each test resets first, since in a random order another file's job may be left in the queue. */
describe("resetDb", () => {
  beforeEach(resetDb);

  it("leaves every table of the schema empty", async () => {
    const owner = await insertTestUser();
    await insertTestOrganization(owner.id);
    await resetDb();

    const tables = Object.values(schema).flatMap((value) =>
      is(value, PgTable) ? [value as PgTable] : [],
    );
    expect(tables.length).toBeGreaterThan(5);
    const left: string[] = [];
    for (const table of tables) {
      const [row] = await db.select({ rows: count() }).from(table);
      if ((row?.rows ?? 0) > 0) left.push(`${getTableName(table)}: ${row?.rows}`);
    }
    expect(left).toEqual([]);
  });

  it("leaves no job and no schedule of the queue", async () => {
    // What a worker test leaves: a queue with a schedule and a job sent to it.
    const jobs = await startJobs(
      jobsConnection(),
      [
        {
          name: "reset-probe",
          cron: "0 3 * * *",
          run: async () => {},
          failure: { retries: 0, retryDelaySeconds: 1, backoff: false, timeoutSeconds: 60 },
        },
      ],
      { onError: () => {}, onSucceeded: () => {}, onExhausted: () => {} },
      { pollingIntervalSeconds: 60 },
    );
    expect(await jobs.runNow("reset-probe")).not.toBeNull();
    await jobs.stop(0);

    const rows = async (table: string) =>
      rawRows<{ rows: number }>(
        await db.execute(sql.raw(`select count(*)::int as rows from ${JOBS_SCHEMA}.${table}`)),
      )[0]?.rows;
    expect([await rows("job"), await rows("schedule")]).toEqual([1, 1]);
    await resetDb();
    expect([await rows("job"), await rows("schedule")]).toEqual([0, 0]);
  });
});
