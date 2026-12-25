import { afterEach, describe, expect, it } from "bun:test";
import { sql } from "drizzle-orm";
import { journalEntries } from "../../../src/db/migration-journal";
import { JOBS_SCHEMA_VERSION } from "../../../src/integrations/pg-boss";
import { SchemaGateError, waitForSchema } from "../../../src/jobs/schema-gate";
import { db } from "../../helpers/db";

/** An older or newer build is played by handing the gate another journal or queue version. */
const migrationsFolder = new URL("../../../drizzle", import.meta.url).pathname;
const entries = await journalEntries(migrationsFolder);
const NEXT = { tag: "9999_not_yet_applied", when: 4_102_444_800_000 };

const gate = (overrides: Partial<Parameters<typeof waitForSchema>[0]> = {}) =>
  waitForSchema({
    db,
    entries,
    jobsSchema: JOBS_SCHEMA_VERSION,
    allowForeignHistory: false,
    pollMs: 20,
    boundMs: 300,
    ...overrides,
  });

/** Earlier than any of ours, so it reads as another project's migration. */
const FOREIGN_WHEN = 1;
const recordForeignMigration = () =>
  db.execute(
    sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', ${FOREIGN_WHEN})`,
  );

afterEach(async () => {
  await db.execute(
    sql`delete from drizzle.__drizzle_migrations where created_at in (${NEXT.when}, ${FOREIGN_WHEN})`,
  );
});

describe("the worker's schema gate", () => {
  it("opens on the schema this build carries", async () => {
    expect(entries.length).toBeGreaterThan(0);
    await gate();
  });

  it("waits for a migration not yet applied, and opens once it is", async () => {
    const waitedFor: string[] = [];
    await gate({
      entries: [...entries, NEXT],
      boundMs: 5_000,
      onWaiting: async (awaited) => {
        if (waitedFor.push(awaited) === 2) {
          await db.execute(
            sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', ${NEXT.when})`,
          );
        }
      },
    });
    expect(waitedFor[0]).toBe(`migration ${NEXT.tag}`);
    expect(waitedFor.length).toBeGreaterThanOrEqual(2);
  });

  it("refuses an older schema once its bound has passed", async () => {
    const waitedFor: string[] = [];
    const refusal = await gate({
      entries: [...entries, NEXT],
      onWaiting: async (awaited) => {
        waitedFor.push(awaited);
      },
    }).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(SchemaGateError);
    expect((refusal as Error).message).toContain(`still lacks migration ${NEXT.tag}`);
    // It waited out its bound before refusing, never at its first look.
    expect(waitedFor[0]).toBe(`migration ${NEXT.tag}`);
  });

  it("refuses an older queue schema once its bound has passed", async () => {
    const refusal = await gate({ jobsSchema: JOBS_SCHEMA_VERSION + 1 }).catch(
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(SchemaGateError);
    expect((refusal as Error).message).toContain(`queue schema ${JOBS_SCHEMA_VERSION + 1}`);
  });

  it("opens at once on a database a newer release migrated", async () => {
    // Release N restarted after N+1 migrated, which N+1's migrations are written to allow.
    await db.execute(
      sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('next', ${NEXT.when})`,
    );
    const waited: string[] = [];
    await gate({
      boundMs: 60_000,
      onWaiting: (awaited) => {
        waited.push(awaited);
      },
    });
    expect(waited).toEqual([]);
  });

  it("refuses at once a history this build's journal did not write", async () => {
    // A migration recorded before the journal's first one: another project's,
    // or a branch's that never merged.
    await recordForeignMigration();
    const waited: string[] = [];
    const refusal = await gate({
      boundMs: 60_000,
      onWaiting: (awaited) => {
        waited.push(awaited);
      },
    }).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(SchemaGateError);
    expect((refusal as Error).message).toContain(
      "records 1 migration(s) its journal does not know, not all after its own",
    );
    expect(waited).toEqual([]);
  });

  it("refuses at once a queue schema newer than its pg-boss", async () => {
    const refusal = await gate({ jobsSchema: JOBS_SCHEMA_VERSION - 1, boundMs: 60_000 }).catch(
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(SchemaGateError);
    expect((refusal as Error).message).toContain(`newer than the ${JOBS_SCHEMA_VERSION - 1}`);
  });

  it("accepts a foreign history when ALLOW_FOREIGN_DATABASE adopted it", async () => {
    await recordForeignMigration();
    const opened = await gate({ allowForeignHistory: true }).then(
      () => "open",
      (error: Error) => error.message,
    );
    expect(opened).toBe("open");
  });
});
