import { beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { sql } from "drizzle-orm";
import { rawRows } from "../../../../src/db/returning";
import { invitation } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** The columns come from the catalogue, so a table a module adds is searched with no step. */
const app = createTestApp();

const ADDRESS = "Quillfeather.Zephyrine@example.test";
const NAME = "Zephyrine Quillfeather";

/**
 * Where a pseudonymous id may outlive the person, for a bounded time. The
 * analytics' erasure job holds it too, but this suite configures no analytics.
 */
const KEPT_IDS: Record<string, string> = {
  "throttle.key":
    "a throttle's counter keyed by the account's id (`write:<id>`) lives THROTTLE_KEPT_DAYS at most, then the cleanup deletes it",
};

/** Each `schema.table.column` of the application's schema and the queue's. */
async function columns(): Promise<{ schema: string; table: string; column: string }[]> {
  return rawRows<{ schema: string; table: string; column: string }>(
    await db.execute(sql`
      select c.table_schema as schema, c.table_name as "table", c.column_name as column
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name
      where t.table_type = 'BASE TABLE'
        and c.table_schema in (current_schema(), 'pgboss')
      order by 1, 2, 3`),
  );
}

/** The columns holding one of `needles`, as `table.column` (the queue's as `pgboss.table.column`). */
async function holding(needles: readonly string[]): Promise<string[]> {
  const own = rawRows<{ schema: string }>(
    await db.execute(sql`select current_schema() as schema`),
  )[0]?.schema;
  const patterns = `{${needles.map((needle) => `"%${needle.toLowerCase()}%"`).join(",")}}`;
  // One statement for every column: one per column ran past the timeout under load.
  const probes = (await columns()).map(({ schema, table, column }) => {
    const name = schema === own ? `${table}.${column}` : `${schema}.${table}.${column}`;
    return sql`select ${name}::text as name where exists (select 1 from ${sql.raw(`"${schema}"."${table}"`)} where lower(${sql.raw(`"${column}"::text`)}) like any(${patterns}::text[]))`;
  });
  const rows = rawRows<{ name: string }>(
    await db.execute(sql.join(probes, sql.raw(" union all "))),
  );
  return rows.map((row) => row.name);
}

describe("an account's deletion reaches every column that names its person", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("leaves no column holding their address or name, and their id only where it is kept with why", async () => {
    // An organization another owner keeps: its rows outlive the person.
    const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
    await owner.client.call("/api/auth/organization/invite-member", {
      email: ADDRESS,
      role: "editor",
    });
    const [pending] = await db.select({ id: invitation.id }).from(invitation);
    const person = new RealAuthClient(app);
    await person.signIn(ADDRESS);
    expect(
      (await person.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id }))
        .status,
    ).toBe(200);
    const me = await person.call<ApiResponse<UserProfileDTO>>("/api/v1/me");
    const { id, revision } = me.json.data;
    expect((await person.patch("/api/v1/me", { name: NAME }, revision)).status).toBe(200);

    const percentEncoded = encodeURIComponent(ADDRESS);
    const needles = [ADDRESS, percentEncoded, NAME];
    expect((await holding(needles)).length).toBeGreaterThan(0);

    const operator = new RealAuthClient(app);
    await operator.signIn("operator@example.test");
    const removed = await operator.call("/api/auth/admin/remove-user", { userId: id });
    expect(removed.status).toBe(200);

    expect(await holding(needles)).toEqual([]);
    // Each exemption names a column that holds the id, so none outlives its reason.
    expect((await holding([id])).sort()).toEqual(Object.keys(KEPT_IDS).sort());
  });
});
