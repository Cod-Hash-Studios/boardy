import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { until } from "@app/testing/wait";
import { drizzle } from "drizzle-orm/postgres-js";
import { grantApplication, schemaPowerProblem, schemaPowersOf } from "../../../src/db/privileges";
import { type ScheduledJob, startJobs, superviseJobs } from "../../../src/integrations/pg-boss";
import { tablesOwnedByOrganizations } from "../../../src/modules/organizations/queries/deletion";
import {
  jobsConnection,
  ownerConnection,
  type PlainConnection,
  POSTGRES_URL,
  plainConnection,
} from "../../helpers/db";

/**
 * With two roles, the application's role cannot change the schema, so an
 * injection cannot drop a table or rewrite the audit log. The migrator owns the schema and grants the rest.
 */
describe("the application's role", () => {
  // Roles are server-wide, so this one is named after the worker's database to avoid clashing with other runs.
  const role = `${new URL(POSTGRES_URL as string).pathname.slice(1)}_app_role`;
  const password = crypto.randomUUID();
  // Made in beforeAll, since Bun runs a skipped describe's body too.
  let owner: PlainConnection;
  let application: PlainConnection | null = null;
  let applicationUrl = "";

  beforeAll(async () => {
    owner = ownerConnection();
    if ((await owner`select 1 from pg_roles where rolname = ${role}`).length > 0)
      await owner.unsafe(`drop owned by "${role}"`);
    await owner.unsafe(`drop role if exists "${role}"`);
    await owner.unsafe(`create role "${role}" login password '${password}'`);
    await grantApplication(owner, role);
    const url = new URL(POSTGRES_URL as string);
    url.username = role;
    url.password = password;
    applicationUrl = url.toString();
    application = plainConnection(applicationUrl);
  });

  afterAll(async () => {
    await application?.end();
    await owner.unsafe(`drop owned by "${role}"`);
    await owner.unsafe(`drop role if exists "${role}"`);
    await owner.end();
  });

  it("reads and writes the application's rows, and reads the migrations' journal", async () => {
    const sql = application as PlainConnection;
    const allowed = (statement: string) =>
      sql.unsafe(statement).then(
        () => "ran",
        (error: Error) => error.message,
      );
    expect(await allowed('select count(*) from "user"')).toBe("ran");
    expect(await allowed("select count(*) from drizzle.__drizzle_migrations")).toBe("ran");
    await sql`insert into "throttle" (key, count, window_start) values ('privileges-test', 1, now())`;
    const written = await sql`delete from "throttle" where key = 'privileges-test' returning key`;
    expect([...written]).toEqual([{ key: "privileges-test" }]);
  });

  it("rewrites no audit entry but to erase a person from it", async () => {
    const sql = application as PlainConnection;
    const tried = (statement: string) =>
      sql.unsafe(statement).then(
        () => "ran",
        (error: Error) => error.message,
      );
    // The audit facts stay as written.
    for (const column of ["action", "organization_id", "target_id", "created_at", "actor_id"])
      expect(await tried(`update "audit_log" set "${column}" = "${column}" where false`)).toMatch(
        /permission denied/,
      );
    // The erasure's two writes (`scrubAuditPersonalData`).
    expect(await tried(`update "audit_log" set "actor_label" = null where false`)).toBe("ran");
    expect(await tried(`update "audit_log" set "metadata" = "metadata" where false`)).toBe("ran");
  });

  it("writes an AI ledger row once, and deletes it only with its organization", async () => {
    const sql = application as PlainConnection;
    const tried = (statement: string) =>
      sql.unsafe(statement).then(
        () => "ran",
        (error: Error) => error.message,
      );
    expect(await tried(`update "ai_actions" set "task" = "task" where false`)).toMatch(
      /permission denied/,
    );
    expect(await tried(`delete from "ai_actions" where false`)).toMatch(/permission denied/);

    // The purge empties each table it may, and leaves this one to the cascade, which runs as its owner.
    const purge = drizzle(applicationUrl);
    const purged = (await tablesOwnedByOrganizations(purge)).map(({ table }) => table);
    await purge.$client.end();
    expect(purged).toContain("audit_log");
    expect(purged).not.toContain("ai_actions");
    const organizationId = crypto.randomUUID();
    await owner`insert into organization (id, name, slug, created_at)
      values (${organizationId}, 'ledger', ${`ledger-${process.pid}`}, now())`;
    await owner`insert into ai_actions (organization_id, task, capability, policy_version,
      prompt_version, unit, currency, idempotency_key, outcome, refusal)
      values (${organizationId}, 'probe.extract', 'structured', 1, 1, 'tokens', 'USD',
      ${crypto.randomUUID()}, 'refused', 'over_budget')`;
    expect(await tried(`delete from organization where id = '${organizationId}'`)).toBe("ran");
    const [left] =
      await owner`select count(*)::int as n from ai_actions where organization_id = ${organizationId}`;
    expect(left?.n).toBe(0);
  });

  it("changes no schema", async () => {
    const sql = application as PlainConnection;
    const refusal = (statement: string) =>
      sql.unsafe(statement).then(
        () => "ran",
        (error: Error) => error.message,
      );
    expect(await refusal("create table intruder (id int)")).toMatch(/permission denied/);
    expect(await refusal('drop table "audit_log"')).toMatch(/must be owner/);
    expect(await refusal('alter table "audit_log" add column x int')).toMatch(/must be owner/);
  });

  it("is the one a process serving people may run as: no superuser, owner of nothing", async () => {
    const powers = await schemaPowersOf(application as PlainConnection);
    expect(powers).toEqual({ superuser: false, owns: [] });
    expect(schemaPowerProblem(powers)).toBeNull();
    // The owner's, as when DATABASE_MIGRATION_URL is left unset, is refused.
    expect(schemaPowerProblem(await schemaPowersOf(owner))).not.toBeNull();
  });

  it("is refused once it may act as the owner, a member of the owner's role", async () => {
    const [{ name } = { name: "" }] = await owner<{ name: string }[]>`
      select pg_get_userbyid(relowner) as name from pg_class where relname = 'audit_log'`;
    await owner.unsafe(`grant "${name}" to "${role}"`);
    try {
      const powers = await schemaPowersOf(application as PlainConnection);
      expect(powers.superuser).toBe(false);
      expect(powers.owns.length).toBeGreaterThan(0);
      expect(schemaPowerProblem(powers)).toContain(powers.owns[0] as string);
    } finally {
      await owner.unsafe(`revoke "${name}" from "${role}"`);
    }
  });

  it("works the queue as the worker does, and leaves its maintenance to the owner's supervisor", async () => {
    const name = `as-application-${crypto.randomUUID().slice(0, 8)}`;
    let ran = 0;
    const job: ScheduledJob = {
      name,
      // New Year's midnight, so the schedule never fires during the test.
      cron: "0 0 1 1 *",
      run: async () => {
        ran += 1;
      },
      failure: { retries: 0, retryDelaySeconds: 0, backoff: false, timeoutSeconds: 30 },
    };
    const errors: unknown[] = [];
    const supervised = async () => {
      const [queue] = await owner<{ at: Date | null }[]>`
        select monitor_claim_on as at from pgboss.queue where name = ${name}`;
      return queue?.at ?? null;
    };
    // Its queue, its schedule and its job, all rows, which the grants allow.
    const running = await startJobs(
      { ...jobsConnection(), connectionString: applicationUrl, applicationName: name },
      [job],
      {
        onError: (error) => errors.push(error),
        onSucceeded: () => undefined,
        onExhausted: () => undefined,
      },
      { pollingIntervalSeconds: 0.5 },
    );
    let supervisor: { stop: () => Promise<void> } | null = null;
    try {
      expect(await running.schedules()).toContainEqual({ name, cron: job.cron, timezone: "UTC" });
      await running.runNow(name);
      await until("the job ran as the application's role", () => ran === 1, { timeoutMs: 10_000 });
      // The worker supervises nothing: a rebuild of the queue's indexes is the owner's alone.
      const working = await owner<{ supervise: boolean; schedule: boolean }[]>`
        select supervise, schedule from pgboss.instance where application_name = ${name}`;
      expect([...working]).toEqual([{ supervise: false, schedule: true }]);
      expect(await supervised()).toBeNull();
      expect(
        await (application as PlainConnection).unsafe("reindex table pgboss.queue").then(
          () => "ran",
          (error: Error) => error.message,
        ),
      ).toMatch(/permission denied for table queue/);

      supervisor = await superviseJobs(jobsConnection(), (error) => errors.push(error), {
        intervalSeconds: 1,
      });
      await until("the supervisor's pass", async () => (await supervised()) !== null, {
        timeoutMs: 10_000,
      });
      expect(errors).toEqual([]);
    } finally {
      await supervisor?.stop();
      await running.stop(1_000);
    }
  }, 30_000);
});

describe("pg-boss's background index builds", () => {
  const index = "probe_bam_i";
  let owner: PlainConnection;
  beforeAll(() => {
    owner = ownerConnection();
  });
  afterAll(async () => {
    await owner.unsafe(`drop index if exists pgboss.${index}`);
    await owner.unsafe("delete from pgboss.bam where name = 'probe'");
    await owner.end();
  });

  /** A pg-boss upgrade queues them in its migration; the migrator stops before they run. */
  it("are run by the supervisor, which lasts as the owner", async () => {
    await owner.unsafe(
      `insert into pgboss.bam (name, version, status, table_name, command)
       select 'probe', version, 'pending', 'job_common',
              'CREATE INDEX CONCURRENTLY IF NOT EXISTS ${index} ON pgboss.job_common (id)'
       from pgboss.version`,
    );
    // A poll stamps the version's row, and the next waits out pg-boss's interval from it.
    await owner.unsafe("update pgboss.version set bam_on = null");
    const errors: unknown[] = [];
    const supervisor = await superviseJobs(jobsConnection(), (error) => errors.push(error));
    try {
      await until(
        "the build to complete",
        async () =>
          (await owner`select 1 from pgboss.bam where name = 'probe' and status = 'completed'`)
            .length === 1,
        { timeoutMs: 10_000 },
      );
      expect(await owner`select 1 from pg_indexes where indexname = ${index}`).toHaveLength(1);
      expect(errors).toEqual([]);
    } finally {
      await supervisor.stop();
    }
  }, 30_000);
});
