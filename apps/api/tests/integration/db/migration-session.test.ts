import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { until } from "@app/testing/wait";
import { sql } from "drizzle-orm";
import {
  type MigrationSession,
  openMigrationSession,
  withMigrationLock,
} from "../../../src/db/migration-session";
import { MigrationRefusedError } from "../../../src/db/migrator";
import { rawRows } from "../../../src/db/returning";
import { db, POSTGRES_URL, terminateSessionsOf } from "../../helpers/db";

const opened: MigrationSession[] = [];
function session(applicationName: string): MigrationSession {
  const opening = openMigrationSession({ url: POSTGRES_URL, ssl: false, applicationName });
  opened.push(opening);
  return opening;
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map((each) => each.end()));
  await db.execute(sql`drop table if exists migration_session_probe`);
});

describe("the migrator's session", () => {
  it("refuses every statement once its connection closed, since its advisory lock closed with it", async () => {
    const name = "api-tests-migrator-closed";
    const migrator = session(name);
    const peer = session("api-tests-migrator-peer");
    await withMigrationLock(migrator, async () => {
      expect(await terminateSessionsOf(name)).toBe(1);
      // The statement that first sees the close is refused, never sent on a new connection.
      await until(
        "the migrator to refuse a statement",
        async () =>
          (await migrator.db.execute(sql`select 1`).then(
            () => null,
            (error: unknown) => error,
          )) instanceof MigrationRefusedError,
      );
      expect(() => migrator.sql).toThrow(MigrationRefusedError);
    });
    // The lock went with the connection: running on would have raced the peer.
    expect(await withMigrationLock(peer, async () => "held")).toBe("held");
  });

  it("waits for its peer holding no snapshot, so the peer's concurrent index build ends", async () => {
    await db.execute(sql`create table migration_session_probe (id integer)`);
    const first = session("api-tests-migrator-first");
    const second = session("api-tests-migrator-second");
    const lines: string[] = [];
    const spy = spyOn(console, "log").mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    const order: string[] = [];
    try {
      const waited = await withMigrationLock(first, async () => {
        const waiting = withMigrationLock(second, async () => order.push("second"), {
          pollMs: 20,
        });
        await until("the second replica to wait", () =>
          lines.some((line) => line.includes("waiting for another replica's migration")),
        );
        // In `pg_advisory_lock()` the waiting peer held a snapshot this build
        // waited for, and Postgres ended the build as a deadlock.
        await first.db.execute(
          sql`create index concurrently "migration_session_probe_id_idx" on migration_session_probe (id)`,
        );
        order.push("first");
        return { waiting };
      });
      await waited.waiting;
    } finally {
      spy.mockRestore();
    }
    expect(order).toEqual(["first", "second"]);
    const valid = rawRows<{ valid: boolean }>(
      await db.execute(
        sql`select indisvalid as valid from pg_index where indexrelid = 'migration_session_probe_id_idx'::regclass`,
      ),
    );
    expect(valid).toEqual([{ valid: true }]);
  });
});
