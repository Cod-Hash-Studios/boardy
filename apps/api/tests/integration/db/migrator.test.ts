import { afterAll, afterEach, describe, expect, it, spyOn } from "bun:test";
import { cp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { scratchDirectory } from "@app/testing/files";
import { sql } from "drizzle-orm";
import {
  type JournalEntry,
  journalEntries,
  NO_TRANSACTION,
} from "../../../src/db/migration-journal";
import { type MigrationSession, openMigrationSession } from "../../../src/db/migration-session";
import {
  MigrationRefusedError,
  migrateDatabase,
  retryOnContention,
} from "../../../src/db/migrator";
import { rawRows } from "../../../src/db/returning";
import { sqlstateOf } from "../../../src/db/sqlstate";
import { db, migrationsFolder, POSTGRES_URL, plainConnection, whileLocked } from "../../helpers/db";

/** Another build is played by a copy of the migrations folder whose journal lacks or adds an entry. */
const entries = await journalEntries(migrationsFolder);
const PROBE = { tag: "9999_migrator_probe", when: 4_102_444_800_000 };
const NEXT = { tag: "9999_migrator_next", when: PROBE.when + 1 };
/** Earlier than any of ours, so it reads as another project's migration. */
const FOREIGN_WHEN = 1;
// Shared by the file's tests, so it is disposed after them rather than by a scope.
const scratch = await scratchDirectory("migrator-");

async function buildWith(
  journal: JournalEntry[],
  extra: Record<string, string> = {},
): Promise<string> {
  const folder = join(scratch.path, crypto.randomUUID());
  await cp(migrationsFolder, folder, { recursive: true });
  await writeFile(
    join(folder, "meta/_journal.json"),
    JSON.stringify({
      version: "7",
      dialect: "postgresql",
      entries: journal.map((entry, idx) => ({ idx, version: "7", breakpoints: true, ...entry })),
    }),
  );
  for (const [tag, text] of Object.entries(extra))
    await writeFile(join(folder, `${tag}.sql`), text);
  return folder;
}

/** Also counts the queue's migrations. */
async function migrateWith(folder: string, allowForeignHistory = false) {
  const calls = { jobs: 0 };
  const run = migrateDatabase({
    db,
    folder,
    allowForeignHistory,
    migrateJobs: async () => {
      calls.jobs++;
    },
  });
  return { run, calls };
}

/** The session `db/migrate.ts` runs on, ended after each test. */
const sessions: MigrationSession[] = [];
function migratorSession(statementTimeoutMs?: number): MigrationSession {
  const session = openMigrationSession({
    url: POSTGRES_URL,
    ssl: false,
    applicationName: "api-tests-migrator",
    statementTimeoutMs,
  });
  sessions.push(session);
  return session;
}

const recorded = async () =>
  rawRows<{ created_at: unknown }>(
    await db.execute(sql`select created_at from drizzle.__drizzle_migrations order by id`),
  ).map((row) => String(row.created_at));

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.end()));
  await db.execute(sql`drop table if exists migrator_probe, migrator_probe_next`);
  await db.execute(sql`drop schema if exists migrator_probe_queue cascade`);
  await db.execute(
    sql`delete from drizzle.__drizzle_migrations where created_at in (${PROBE.when}, ${NEXT.when}, ${FOREIGN_WHEN})`,
  );
});

afterAll(() => scratch[Symbol.asyncDispose]());

describe("the migrator", () => {
  it("does nothing on a database at this build's migrations, then migrates the queue", async () => {
    const before = await recorded();
    const { run, calls } = await migrateWith(migrationsFolder);
    expect(await run).toBe("migrated");
    expect(await recorded()).toEqual(before);
    expect(calls).toEqual({ jobs: 1 });
  });

  it("applies the migration a database lacks", async () => {
    const folder = await buildWith([...entries, PROBE], {
      [PROBE.tag]: 'CREATE TABLE "migrator_probe" ("id" integer);',
    });
    const { run } = await migrateWith(folder);
    expect(await run).toBe("migrated");
    expect(await recorded()).toContain(String(PROBE.when));
    expect(rawRows(await db.execute(sql`select * from migrator_probe`))).toEqual([]);
  });

  it("starts a build older than the database, applying nothing, with a warning", async () => {
    // Release N booted after release N+1 migrated: a rollback, or a replica
    // of N restarted mid deploy.
    const warnings: string[] = [];
    const spy = spyOn(console, "warn").mockImplementation((line: unknown) => {
      warnings.push(String(line));
    });
    try {
      await db.execute(
        sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('next', ${PROBE.when})`,
      );
      const before = await recorded();
      const { run, calls } = await migrateWith(migrationsFolder);
      expect(await run).toBe("ahead");
      expect(await recorded()).toEqual(before);
      expect(calls).toEqual({ jobs: 0 });
    } finally {
      spy.mockRestore();
    }
    expect(warnings.join("\n")).toContain("the database is ahead of this build");
  });

  it("refuses a history its journal did not write", async () => {
    await db.execute(
      sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', ${FOREIGN_WHEN})`,
    );
    const { run, calls } = await migrateWith(migrationsFolder);
    const refusal = await run.catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(MigrationRefusedError);
    expect((refusal as Error).message).toContain(
      "records 1 migration(s) this application's journal does not know, not all after its own",
    );
    expect(calls).toEqual({ jobs: 0 });
  });

  it("adopts a history its journal did not write when ALLOW_FOREIGN_DATABASE says so", async () => {
    await db.execute(
      sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', ${FOREIGN_WHEN})`,
    );
    const { run, calls } = await migrateWith(migrationsFolder, true);
    expect(await run).toBe("migrated");
    expect(calls).toEqual({ jobs: 1 });
  });

  it("applies a migration merged after a later one was applied, which Drizzle's migrator skipped", async () => {
    const last = entries.at(-1);
    if (!last) throw new Error("the journal is empty");
    const late = { tag: "9998_merged_late", when: last.when - 1 };
    await db.execute(sql`delete from drizzle.__drizzle_migrations where created_at = ${late.when}`);
    const folder = await buildWith([...entries.slice(0, -1), late, last], {
      [late.tag]: 'CREATE TABLE "migrator_probe" ("id" integer);',
    });
    try {
      expect(await (await migrateWith(folder)).run).toBe("migrated");
      expect(await recorded()).toContain(String(late.when));
      expect(rawRows(await db.execute(sql`select * from migrator_probe`))).toEqual([]);
    } finally {
      await db.execute(
        sql`delete from drizzle.__drizzle_migrations where created_at = ${late.when}`,
      );
    }
  });

  it("commits each migration alone: one that fails leaves the one before it applied", async () => {
    const folder = await buildWith([...entries, PROBE, NEXT], {
      [PROBE.tag]: 'CREATE TABLE "migrator_probe" ("id" integer);',
      [NEXT.tag]: 'ALTER TABLE "migrator_probe" ADD COLUMN "x" integer;\nSELECT 1/0;',
    });
    const refusal = await (await migrateWith(folder)).run.catch((error: unknown) => error);
    // Drizzle's error names the query; Postgres' reason is its cause.
    expect(String((refusal as { cause?: unknown }).cause)).toContain("division by zero");
    expect(await recorded()).toContain(String(PROBE.when));
    expect(await recorded()).not.toContain(String(NEXT.when));
    const columns = rawRows<{ column_name: string }>(
      await db.execute(
        sql`select column_name from information_schema.columns where table_name = 'migrator_probe'`,
      ),
    );
    expect(columns.map((column) => column.column_name)).toEqual(["id"]);
  });

  it(`runs a file opening with "${NO_TRANSACTION}" outside a transaction`, async () => {
    await db.execute(sql`create table migrator_probe (id integer)`);
    const folder = await buildWith([...entries, PROBE], {
      [PROBE.tag]: `${NO_TRANSACTION}\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "migrator_probe_id_idx" ON "migrator_probe" ("id");`,
    });
    expect(await (await migrateWith(folder)).run).toBe("migrated");
    const valid = rawRows<{ valid: boolean }>(
      await db.execute(
        sql`select indisvalid as valid from pg_index where indexrelid = 'migrator_probe_id_idx'::regclass`,
      ),
    );
    expect(valid).toEqual([{ valid: true }]);
  });

  it(`refuses a file opening with "${NO_TRANSACTION}" that holds two statements, running neither`, async () => {
    await db.execute(sql`create table migrator_probe (id integer)`);
    const folder = await buildWith([...entries, PROBE], {
      [PROBE.tag]: `${NO_TRANSACTION}\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "migrator_probe_id_idx" ON "migrator_probe" ("id");--> statement-breakpoint\nALTER TABLE "migrator_probe" ADD COLUMN "x" integer;`,
    });
    const refusal = await (await migrateWith(folder)).run.catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(MigrationRefusedError);
    expect(String(refusal)).toContain(PROBE.tag);
    expect(await recorded()).not.toContain(String(PROBE.when));
    const built = rawRows(
      await db.execute(sql`select 1 from pg_class where relname = 'migrator_probe_id_idx'`),
    );
    expect(built).toEqual([]);
  });

  it("drops the invalid index a failed concurrent build left, so a retry builds it again", async () => {
    await db.execute(sql`create table migrator_probe (id integer)`);
    await db.execute(sql`insert into migrator_probe values (1), (1)`);
    const folder = await buildWith([...entries, PROBE], {
      [PROBE.tag]: `${NO_TRANSACTION}\nCREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "migrator_probe_id_key" ON "migrator_probe" ("id");`,
    });
    const refusal = await (await migrateWith(folder)).run.catch((error: unknown) => error);
    expect(String(refusal)).toContain("migrator_probe_id_key");
    expect(await recorded()).not.toContain(String(PROBE.when));
    const left = rawRows(
      await db.execute(sql`select 1 from pg_class where relname = 'migrator_probe_id_key'`),
    );
    expect(left).toEqual([]);
  });

  /** As a killed or timed-out concurrent index build leaves it. */
  const invalidate = (name: string) =>
    `update pg_index set indisvalid = false where indexrelid = '${name}'::regclass;`;
  const validity = async (name: string) =>
    rawRows<{ valid: boolean }>(
      await db.execute(
        sql`select indisvalid as valid from pg_index where indexrelid = ${name}::regclass`,
      ),
    );

  it("builds again an index an earlier run left invalid, which IF NOT EXISTS would take for built", async () => {
    await db.execute(sql`create table migrator_probe (id integer)`);
    await db.execute(sql.raw(`create index "migrator_probe_id_idx" on migrator_probe (id)`));
    await db.execute(sql.raw(invalidate("migrator_probe_id_idx")));
    const folder = await buildWith([...entries, PROBE], {
      [PROBE.tag]: `${NO_TRANSACTION}\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "migrator_probe_id_idx" ON "migrator_probe" ("id");`,
    });
    expect(await (await migrateWith(folder)).run).toBe("migrated");
    expect(await validity("migrator_probe_id_idx")).toEqual([{ valid: true }]);
    expect(await recorded()).toContain(String(PROBE.when));
  });

  it("records no file whose statements leave an index invalid", async () => {
    await db.execute(sql`create table migrator_probe (id integer)`);
    // Built valid before the run; the file's one statement leaves it invalid.
    await db.execute(sql`create index "migrator_probe_id_idx" on "migrator_probe" ("id")`);
    const folder = await buildWith([...entries, PROBE], {
      [PROBE.tag]: `${NO_TRANSACTION}\n${invalidate("migrator_probe_id_idx")}`,
    });
    const refusal = await (await migrateWith(folder)).run.catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(MigrationRefusedError);
    expect(String(refusal)).toContain("migrator_probe_id_idx");
    expect(await recorded()).not.toContain(String(PROBE.when));
  });

  it("leaves alone an invalid index outside public, as pg-boss's own builds are", async () => {
    await db.execute(sql`create table migrator_probe (id integer)`);
    await db.execute(sql`create schema migrator_probe_queue`);
    await db.execute(sql`create table migrator_probe_queue.job (id integer)`);
    // As a failed REINDEX CONCURRENTLY of pg-boss's leaves it.
    await db.execute(sql`create index "job_i1_ccnew" on migrator_probe_queue.job (id)`);
    await db.execute(sql.raw(invalidate("migrator_probe_queue.job_i1_ccnew")));
    const folder = await buildWith([...entries, PROBE], {
      [PROBE.tag]: `${NO_TRANSACTION}\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "migrator_probe_id_idx" ON "migrator_probe" ("id");`,
    });
    expect(await (await migrateWith(folder)).run).toBe("migrated");
    expect(await validity("migrator_probe_queue.job_i1_ccnew")).toEqual([{ valid: false }]);
  });

  /** A concurrent build an open writer holds, as one another session runs. */
  const buildingBeside = async (
    meanwhile: () => Promise<unknown>,
  ): Promise<{ validAfter: unknown }> => {
    const builder = plainConnection();
    try {
      await whileLocked(
        (tx) => tx`insert into migrator_probe values (1)`,
        () =>
          builder.unsafe(
            `create index concurrently "migrator_probe_id_idx" on migrator_probe (id)`,
          ),
        { waiters: 1, meanwhile },
      );
    } finally {
      await builder.end();
    }
    return { validAfter: await validity("migrator_probe_id_idx") };
  };

  it("neither drops nor refuses for its own an index another session is still building", async () => {
    await db.execute(sql`create table migrator_probe (id integer)`);
    await db.execute(sql`create table migrator_probe_next (id integer)`);
    const folder = await buildWith([...entries, PROBE], {
      [PROBE.tag]: `${NO_TRANSACTION}\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "migrator_probe_next_id_idx" ON "migrator_probe_next" ("id");`,
    });
    let outcome: unknown;
    const { validAfter } = await buildingBeside(async () => {
      outcome = await (await migrateWith(folder)).run.catch((error: unknown) => error);
    });
    expect(outcome).toBe("migrated");
    expect(validAfter).toEqual([{ valid: true }]);
    expect(await validity("migrator_probe_next_id_idx")).toEqual([{ valid: true }]);
  });

  it("waits past the lock timeout for a transaction older than its concurrent build", async () => {
    await db.execute(sql`create table migrator_probe (id integer)`);
    const folder = await buildWith([...entries, PROBE], {
      [PROBE.tag]: `${NO_TRANSACTION}\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "migrator_probe_id_idx" ON "migrator_probe" ("id");`,
    });
    const migrator = migratorSession();
    const lockTimeoutMs = 100;
    const outcome = await whileLocked(
      (tx) => tx`insert into migrator_probe values (1)`,
      () =>
        migrateDatabase({
          db: migrator.db,
          folder,
          allowForeignHistory: false,
          migrateJobs: async () => {},
          lockTimeoutMs,
        }),
      // The writer stays open past the lock timeout, which would have aborted the build.
      { waiters: 1, meanwhile: () => Bun.sleep(lockTimeoutMs * 5) },
    );
    expect(outcome).toBe("migrated");
    expect(await validity("migrator_probe_id_idx")).toEqual([{ valid: true }]);
  });

  it("fails, unretried, a concurrent build past the session's statement timeout", async () => {
    await db.execute(sql`create table migrator_probe (id integer)`);
    const folder = await buildWith([...entries, PROBE], {
      [PROBE.tag]: `${NO_TRANSACTION}\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "migrator_probe_id_idx" ON "migrator_probe" ("id");`,
    });
    const migrator = migratorSession(300);
    const warnings: string[] = [];
    const spy = spyOn(console, "warn").mockImplementation((line: unknown) => {
      warnings.push(String(line));
    });
    let run: Promise<unknown> = Promise.resolve();
    try {
      // The writer outlasts the bound: a session left open by hand.
      await whileLocked(
        (tx) => tx`insert into migrator_probe values (1)`,
        () => {
          run = retryOnContention(
            () =>
              migrateDatabase({
                db: migrator.db,
                folder,
                allowForeignHistory: false,
                migrateJobs: async () => {},
              }),
            { pauseMs: 10 },
          ).catch((error: unknown) => error);
          return run;
        },
        { waiters: 1, meanwhile: () => run },
      );
    } finally {
      spy.mockRestore();
    }
    expect(sqlstateOf(await run)).toBe("57014");
    expect(warnings.filter((line) => line.includes("retrying"))).toEqual([]);
    expect(await recorded()).not.toContain(String(PROBE.when));
  });

  describe("on a real server", () => {
    afterEach(async () => {
      await db.execute(sql`drop table if exists migrator_lock_probe`);
    });

    it("gives up a lock another transaction holds, then migrates once it is released", async () => {
      await db.execute(sql`create table migrator_lock_probe (id integer)`);
      const folder = await buildWith([...entries, PROBE], {
        [PROBE.tag]: 'ALTER TABLE "migrator_lock_probe" ADD COLUMN "added" integer;',
      });

      // An open transaction that read the table, so the ALTER's ACCESS EXCLUSIVE lock waits on it.
      const migrator = migratorSession();
      let release = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });

      // The retry's warning is the moment the first attempt gave up.
      const warnings: string[] = [];
      const spy = spyOn(console, "warn").mockImplementation((line: unknown) => {
        warnings.push(String(line));
        release();
      });
      try {
        const outcome = await whileLocked(
          (tx) => tx`select * from migrator_lock_probe`,
          () =>
            retryOnContention(
              () =>
                migrateDatabase({
                  db: migrator.db,
                  folder,
                  allowForeignHistory: false,
                  migrateJobs: async () => {},
                  lockTimeoutMs: 1000,
                }),
              { pauseMs: 10 },
            ),
          { waiters: 1, meanwhile: () => released },
        );
        expect(outcome).toBe("migrated");
      } finally {
        spy.mockRestore();
      }
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('"sqlstate":"55P03"');
      expect(await recorded()).toContain(String(PROBE.when));
    });
  });
});
