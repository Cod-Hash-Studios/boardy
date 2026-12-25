import { describe, expect, it } from "bun:test";
import { getTableName, is } from "drizzle-orm";
import { getTableConfig, PgTable, pgTable, uuid } from "drizzle-orm/pg-core";
import * as schema from "../../../src/db/schema";
import { describedTables, type TableTenancy } from "../../../src/db/table-descriptor";
import {
  TABLES as DESCRIBED,
  descriptorOf,
  type LockedTable,
  personRowsIn,
  type TenantTable,
  type UntenantedTable,
} from "../../../src/db/tables";
import { aiProposals } from "../../../src/modules/ai/schema";

/** Composite keys keep a tenant row from naming another organization's. */

const TABLES = Object.entries(schema as Record<string, unknown>).filter(
  (entry): entry is [string, PgTable] => is(entry[1], PgTable),
);
const tenancyOf = (name: string): TableTenancy | undefined =>
  descriptorOf((schema as Record<string, unknown>)[name])?.tenancy;

const TENANT_TABLES = new Set(
  TABLES.filter(([name]) => tenancyOf(name) === "tenant").map(([, table]) => getTableName(table)),
);

/**
 * A tenant table needs a non-null `organization_id` and composite keys to other tenant
 * tables. A key on the id alone lets a row name another organization's parent.
 */
function tenantProblems(table: PgTable, tenants: ReadonlySet<string>): string[] {
  const config = getTableConfig(table);
  const problems: string[] = [];
  const column = config.columns.find((candidate) => candidate.name === "organization_id");
  if (!column?.notNull) problems.push(`${config.name}: no organization_id not null`);
  const keys = config.foreignKeys.map((key) => key.reference());
  if (
    !keys.some(
      (key) =>
        getTableName(key.foreignTable) === "organization" &&
        key.columns.map((c) => c.name).join() === "organization_id",
    )
  )
    problems.push(`${config.name}: organization_id references no organization`);
  for (const key of keys) {
    const parent = getTableName(key.foreignTable);
    if (!tenants.has(parent) || parent === config.name) continue;
    const from = key.columns.map((c) => c.name);
    const to = key.foreignColumns.map((c) => c.name);
    if (from[0] !== "organization_id" || to[0] !== "organization_id" || from.length < 2)
      problems.push(
        `${config.name}: (${from.join(", ")}) references ${parent} outside its organization: key it (organization_id, ${from.join(", ")})`,
      );
  }
  return problems;
}

/**
 * A key to `user.id` must cascade or set null, or the person's deletion is refused. A uuid
 * column with no key is reached by nothing, whatever its name, unless its descriptor's
 * `unkeyed` says why. Checking keys, not column names, catches any spelling.
 */
function keyProblems(table: PgTable, unkeyed: readonly string[] = []): string[] {
  const config = getTableConfig(table);
  const problems: string[] = [];
  const keyed = new Set<string>();
  for (const key of config.foreignKeys) {
    const reference = key.reference();
    const columns = reference.columns.map((column) => column.name);
    for (const column of columns) keyed.add(column);
    if (reference.foreignTable !== schema.user) continue;
    if (key.onDelete !== "cascade" && key.onDelete !== "set null")
      problems.push(
        `${config.name}: (${columns.join(", ")}) references user on delete ${key.onDelete ?? "no action"}: cascade a person's own row, set null on a row that outlives them`,
      );
  }
  for (const column of config.columns)
    if (
      column.columnType === "PgUUID" &&
      !column.primary &&
      !keyed.has(column.name) &&
      !unkeyed.includes(column.name)
    )
      problems.push(
        `${config.name}: ${column.name} is a uuid no key holds: reference the row it names, or say why none in its descriptor's unkeyed`,
      );
  return problems;
}

/** By SQL name. */
const unkeyedOf = (table: PgTable): string[] =>
  (descriptorOf(table)?.unkeyed ?? []).map(({ column }) => column.name);

describe("a row naming another is reached by its deletion", () => {
  it("keys every uuid column to the row it names, a person's cascading or setting null", () => {
    expect(TABLES.flatMap(([, table]) => keyProblems(table, unkeyedOf(table)))).toEqual([]);
  });

  it("gives each exemption a reason, and none to a column a key holds", () => {
    const problems = TABLES.flatMap(([, table]) =>
      (descriptorOf(table)?.unkeyed ?? []).flatMap(({ column, reason }) =>
        reason.trim() === "" ||
        getTableConfig(table).foreignKeys.some((key) =>
          key.reference().columns.some((keyed) => keyed.name === column.name),
        )
          ? [`${getTableName(table)}.${column.name}`]
          : [],
      ),
    );
    expect(problems).toEqual([]);
  });

  it("refuses a key that blocks the deletion, and a uuid no key holds whatever its name", () => {
    const planted = pgTable("planted_notes", {
      id: uuid("id").primaryKey(),
      userId: uuid("user_id").references(() => schema.user.id),
      createdBy: uuid("created_by"),
      assigneeId: uuid("assignee_id"),
      inviteeId: uuid("invitee_id"),
      reviewerUserId: uuid("reviewer_user_id").references(() => schema.user.id, {
        onDelete: "restrict",
      }),
      editedBy: uuid("edited_by").references(() => schema.user.id, { onDelete: "set null" }),
      externalRef: uuid("external_ref"),
    });
    expect(keyProblems(planted, ["external_ref"])).toEqual([
      "planted_notes: (user_id) references user on delete no action: cascade a person's own row, set null on a row that outlives them",
      "planted_notes: (reviewer_user_id) references user on delete restrict: cascade a person's own row, set null on a row that outlives them",
      "planted_notes: created_by is a uuid no key holds: reference the row it names, or say why none in its descriptor's unkeyed",
      "planted_notes: assignee_id is a uuid no key holds: reference the row it names, or say why none in its descriptor's unkeyed",
      "planted_notes: invitee_id is a uuid no key holds: reference the row it names, or say why none in its descriptor's unkeyed",
    ]);
  });
});

describe("every table is described once", () => {
  it("describes each table of the schema, once, and nothing else", () => {
    expect(TABLES.length).toBeGreaterThan(10);
    const names = TABLES.map(([name]) => name);
    expect(names.filter((name) => !tenancyOf(name))).toEqual([]);
    const tables = new Set<unknown>(TABLES.map(([, table]) => table));
    expect(
      DESCRIBED.filter(({ table }) => !tables.has(table)).map(({ table }) => getTableName(table)),
    ).toEqual([]);
    const twice = DESCRIBED.filter(
      ({ table }, i) => DESCRIBED.findIndex((other) => other.table === table) !== i,
    );
    expect(twice.map(({ table }) => getTableName(table))).toEqual([]);
  });

  it("ranks each locked table by a positive integer, and names each proposal subject once", () => {
    const ranks = DESCRIBED.flatMap((entry) => ("lockRank" in entry ? [entry.lockRank] : []));
    expect(ranks.length).toBeGreaterThan(0);
    expect(ranks.filter((rank) => !Number.isInteger(rank) || rank < 1)).toEqual([]);
    const subjects = DESCRIBED.flatMap((entry) =>
      "proposalSubject" in entry ? [entry.proposalSubject] : [],
    );
    expect(new Set(subjects).size).toBe(subjects.length);
  });

  it("holds every tenant table to its organization, and its keys to a parent within it", () => {
    const problems = TABLES.filter(([name]) => tenancyOf(name) === "tenant").flatMap(([, table]) =>
      tenantProblems(table, TENANT_TABLES),
    );
    expect(problems).toEqual([]);
  });

  it("refuses a tenant child keyed to its parent by the id alone, and one with no organization", () => {
    const parent = pgTable("planted_parent", {
      id: uuid("id").primaryKey(),
      organizationId: uuid("organization_id")
        .notNull()
        .references(() => schema.organization.id),
    });
    const child = pgTable("planted_child", {
      id: uuid("id").primaryKey(),
      organizationId: uuid("organization_id")
        .notNull()
        .references(() => schema.organization.id),
      parentId: uuid("parent_id").references(() => parent.id),
    });
    const orphan = pgTable("planted_orphan", { id: uuid("id").primaryKey() });
    const tenants = new Set(["planted_parent", "planted_child", "planted_orphan"]);
    expect([...tenantProblems(child, tenants), ...tenantProblems(orphan, tenants)]).toEqual([
      "planted_child: (parent_id) references planted_parent outside its organization: key it (organization_id, parent_id)",
      "planted_orphan: no organization_id not null",
      "planted_orphan: organization_id references no organization",
    ]);
  });
});

describe("the modules' lists are assembled whole", () => {
  it("keeps each table's literal tenancy, which the typecheck holds", () => {
    const tenant: TenantTable = aiProposals;
    const untenanted: UntenantedTable = schema.member;
    // @ts-expect-error -- a membership is its person's, never scoped()
    const notTenant: TenantTable = schema.member;
    // @ts-expect-error -- an organization's proposals are never unscoped()
    const notUntenanted: UntenantedTable = aiProposals;
    const locked: LockedTable = schema.organization;
    void [tenant, untenanted, notTenant, notUntenanted, locked];
  });

  it("finds a person's rows by their owner, through one of their rows, and refuses an owner that reaches no person", () => {
    const rows = personRowsIn(DESCRIBED);
    const of = (table: PgTable) => rows.find((entry) => entry.table === table);
    expect(of(schema.session)).toMatchObject({ by: "person", holders: [schema.session.userId] });
    expect(of(schema.session)?.columns).not.toContain(schema.session.token);
    expect(of(schema.notificationDeliveries)).toMatchObject({
      by: "row",
      holder: schema.notificationDeliveries.notificationId,
      of: { table: schema.notifications, person: schema.notifications.userId },
    });
    expect(of(schema.auditLog)).toMatchObject({
      by: "person",
      holders: [schema.auditLog.actorId, schema.auditLog.impersonatedBy],
    });
    // Global rows are nobody's; a tenant table with no column keyed to a person is the organization's.
    expect(of(schema.throttle)).toBeUndefined();
    expect(of(schema.aiRuns)).toBeUndefined();
    const stray = pgTable("planted_stray", { id: uuid("id").primaryKey(), ref: uuid("ref") });
    expect(() => personRowsIn([{ table: stray, tenancy: "person", owner: stray.ref }])).toThrow(
      "planted_stray's owner is keyed neither to user.id nor to a person table's row keyed to it (db/tables.ts)",
    );
  });

  it("throws at load on a table two modules describe", () => {
    expect(() =>
      describedTables({
        ai: [{ table: aiProposals, tenancy: "tenant" }],
        other: [{ table: aiProposals, tenancy: "tenant" }],
      } as const),
    ).toThrow("other describes a table ai describes already (db/tables.ts)");
  });
});
