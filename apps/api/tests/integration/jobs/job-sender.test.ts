import { describe, expect, it, spyOn } from "bun:test";
import { sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { z } from "zod";
import { rawRows } from "../../../src/db/returning";
import { JOBS_SCHEMA, migrateJobs, type OnDemandJob } from "../../../src/integrations/pg-boss";
import { createJobSender } from "../../../src/integrations/pg-boss/sender";
import { db, jobsConnection } from "../../helpers/db";

/**
 * pg-boss's Drizzle adapter hands each value to postgres.js as it is, so only a
 * real start shows what it binds.
 */
describe("the job sender", () => {
  it("starts and stops on the application's client, reporting no fault", async () => {
    await migrateJobs(jobsConnection());
    const faults: string[] = [];
    const sender = createJobSender(db, (error) => faults.push(String(error)));
    await sender.start();
    await sender.stop();
    expect(faults).toEqual([]);
  });

  it("writes a burst in one insert, each job at its own priority", async () => {
    const name = `burst-${crypto.randomUUID().slice(0, 8)}`;
    const job: OnDemandJob<z.ZodObject<{ n: z.ZodNumber }>> = {
      name,
      payload: z.object({ n: z.number() }),
      key: undefined,
      failure: { retries: 0, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 30 },
      concurrency: 1,
    };
    await migrateJobs(jobsConnection(), [name]);
    const sender = createJobSender(db, () => undefined);
    await sender.start();
    const inserts = spyOn(PgBoss.prototype, "insert");
    try {
      await db.transaction((tx) =>
        sender.enqueue(job, [{ n: 0 }, { n: 1 }, { n: 2 }], tx, { priorities: [0, -1, -2] }),
      );
      expect(inserts).toHaveBeenCalledTimes(1);
    } finally {
      inserts.mockRestore();
      await sender.stop();
    }
    const rows = rawRows<{ data: { n: number }; priority: number }>(
      await db.execute(
        sql`select data, priority from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${name}`,
      ),
    );
    expect(rows.map((row) => [row.data.n, row.priority]).sort()).toEqual([
      [0, 0],
      [1, -1],
      [2, -2],
    ]);
  });
});
