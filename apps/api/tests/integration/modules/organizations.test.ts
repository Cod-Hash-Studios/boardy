import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { LIMITS } from "@app/types";
import type { OrganizationDTO } from "@app/types/modules/organizations/dto";
import { eq, isNull, sql } from "drizzle-orm";
import { BATCH_SIZE } from "../../../src/db/batch";
import {
  auditLog,
  invitation as invitationTable,
  member as memberTable,
  organization as organizationTable,
  session as sessionTable,
  user as userTable,
} from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { recordAudits } from "../../../src/modules/audit";
import {
  accountDeletionImpact,
  deleteOrganizations,
  initialOrganizationId,
  isOrganizationMember,
  memberRole,
  purgeDeletedOrganizations,
} from "../../../src/modules/organizations";
import { markDeleted } from "../../../src/modules/organizations/service";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  grantTo,
  insertTestOrganization,
  insertTestUser,
} from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { DELETE, GET, PATCH, PUT, withAuth } from "../../helpers/request";
import { base64, ONE_PIXEL_PNG } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";
import { organizationIsolation } from "./organizations.isolation";

const app = createTestApp();

/** The organization's one writer, since Better Auth's `/organization/update` is closed. */
describe("the active organization", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  const at = (revision: number) => withAuth({ headers: { "If-Match": `"${revision}"` } });
  const rowOf = async (id: string) =>
    (
      await db
        .select({ name: organizationTable.name, revision: organizationTable.revision })
        .from(organizationTable)
        .where(eq(organizationTable.id, id))
    )[0];

  async function memberOf(role: string) {
    const owner = await insertTestUser();
    const org = await insertTestOrganization(owner.id, "owner", { name: "Acme", slug: "acme" });
    const member = await insertTestUser();
    await addTestMember(org.id, member.id, role);
    await setTestUser(member, createTestSession(member.id, { activeOrganizationId: org.id }));
    return org;
  }

  it("is read by any member, its revision as the ETag", async () => {
    const org = await memberOf("editor");
    const { status, json, raw } = await GET(app, "/api/v1/organization", withAuth());
    expect(status).toBe(200);
    expectSuccess<OrganizationDTO>(json);
    expect(json.data).toEqual({ id: org.id, name: "Acme", slug: "acme", logo: null, revision: 1 });
    expect(raw.headers.get("etag")).toBe('"1"');
  });

  it("is renamed against the revision read, raised and recorded in the rename's transaction", async () => {
    const org = await memberOf("admin");
    const { status, json, raw } = await PATCH(
      app,
      "/api/v1/organization",
      { name: " Acme Group " },
      at(1),
    );
    expect(status).toBe(200);
    expectSuccess<OrganizationDTO>(json);
    expect(json.data).toEqual({
      id: org.id,
      name: "Acme Group",
      slug: "acme",
      logo: null,
      revision: 2,
    });
    expect(raw.headers.get("etag")).toBe('"2"');
    expect(await rowOf(org.id)).toEqual({ name: "Acme Group", revision: 2 });
    expect(
      (await db.select().from(auditLog)).map(({ action, metadata }) => ({ action, metadata })),
    ).toEqual([{ action: "organization.updated", metadata: { fields: ["name"] } }]);
  });

  it("refuses a rename made on a revision another saved over, and one naming none", async () => {
    const org = await memberOf("owner");
    expect((await PATCH(app, "/api/v1/organization", { name: "First" }, at(1))).status).toBe(200);
    const stale = await PATCH(app, "/api/v1/organization", { name: "Second" }, at(1));
    expect(stale.status).toBe(412);
    expectFail(stale.json, "REVISION_CHANGED");
    expect(stale.raw.headers.get("etag")).toBe('"2"');
    const unnamed = await PATCH(app, "/api/v1/organization", { name: "Third" }, withAuth());
    expect(unnamed.status).toBe(428);
    expectFail(unnamed.json, "REVISION_REQUIRED");
    expect(await rowOf(org.id)).toEqual({ name: "First", revision: 2 });
  });

  it("takes a logo read from its bytes, keeps it with the row, and gives its initials back when it is taken away", async () => {
    const org = await memberOf("admin");
    const logo = { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) };
    const set = await PUT(app, "/api/v1/organization/logo", logo, at(1));
    expect(set.status).toBe(200);
    expectSuccess<OrganizationDTO>(set.json);
    expect(set.json.data.logo).toStartWith("data:image/png;base64,");
    expect(set.json.data.revision).toBe(2);
    // Every read of the organization holds it: nothing else is stored or signed for it.
    const read = await GET(app, "/api/v1/organization", withAuth());
    expectSuccess<OrganizationDTO>(read.json);
    expect(read.json.data.logo).toBe(set.json.data.logo);
    // The same logo again writes nothing: no revision raised, no second entry.
    expect((await PUT(app, "/api/v1/organization/logo", logo, at(2))).status).toBe(200);
    const gone = await DELETE(app, "/api/v1/organization/logo", at(2));
    expect(gone.status).toBe(200);
    expectSuccess<OrganizationDTO>(gone.json);
    expect(gone.json.data).toEqual({
      id: org.id,
      name: "Acme",
      slug: "acme",
      logo: null,
      revision: 3,
    });
    expect(
      (await db.select().from(auditLog)).map(({ action, metadata }) => ({ action, metadata })),
    ).toEqual([
      { action: "organization.updated", metadata: { fields: ["logo"] } },
      { action: "organization.updated", metadata: { fields: ["logo"] } },
    ]);
  });

  it("refuses a logo that is no picture, one whose type lies, one too heavy, and one sent on a stale revision", async () => {
    const org = await memberOf("owner");
    const text = await PUT(
      app,
      "/api/v1/organization/logo",
      { mediaType: "image/png", data: base64("<svg onload=alert(1)>") },
      at(1),
    );
    expect(text.status).toBe(415);
    expectFail(text.json, "FILE_TYPE_REFUSED");
    const lying = await PUT(
      app,
      "/api/v1/organization/logo",
      { mediaType: "image/webp", data: base64(ONE_PIXEL_PNG) },
      at(1),
    );
    expectFail(lying.json, "FILE_TYPE_REFUSED");
    const heavy = await PUT(
      app,
      "/api/v1/organization/logo",
      { mediaType: "image/png", data: base64(new Uint8Array(LIMITS.organizationLogoBytes + 1)) },
      at(1),
    );
    expect(heavy.status).toBe(413);
    expectFail(heavy.json, "FILE_TOO_LARGE");
    const stale = await PUT(
      app,
      "/api/v1/organization/logo",
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      at(7),
    );
    expect(stale.status).toBe(412);
    expectFail(stale.json, "REVISION_CHANGED");
    expect(await rowOf(org.id)).toEqual({ name: "Acme", revision: 1 });
  });

  it("refuses a name out of its bounds", async () => {
    const org = await memberOf("owner");
    for (const name of [
      "x".repeat(LIMITS.organizationNameMin - 1),
      "x".repeat(LIMITS.organizationName + 1),
    ]) {
      const { status, json } = await PATCH(app, "/api/v1/organization", { name }, at(1));
      expect(status).toBe(400);
      expectFail(json, "VALIDATION_ERROR");
    }
    expect(await rowOf(org.id)).toEqual({ name: "Acme", revision: 1 });
  });

  describeIsolation(organizationIsolation);
});

/**
 * `organization` has no foreign key to `user`: the `member` rows cascade and
 * the organization stays, with no owner left to delete it.
 */
describe("accountDeletionImpact", () => {
  beforeEach(resetDb);

  it("blocks when the account solely owns an organization others are in", async () => {
    const owner = await insertTestUser();
    const org = await insertTestOrganization(owner.id);
    const colleague = await insertTestUser();
    await addTestMember(org.id, colleague.id, "editor");

    const impact = await accountDeletionImpact(owner.id);
    expect(impact.blocking.map((o) => o.id)).toEqual([org.id]);
    expect(impact.abandoned).toEqual([]);
  });

  it("blocks a sole owner whose role is comma-joined with another", async () => {
    // Better Auth stores several roles joined by `","`. An equality check
    // would miss `"owner,admin"` and let the account go.
    const owner = await insertTestUser();
    const org = await insertTestOrganization(owner.id, ["owner", "admin"]);
    const colleague = await insertTestUser();
    await addTestMember(org.id, colleague.id, "editor");

    const impact = await accountDeletionImpact(owner.id);
    expect(impact.blocking.map((o) => o.id)).toEqual([org.id]);
  });

  it("counts a comma-joined owner as an owner when deciding someone else can own it", async () => {
    // The `owners` subquery splits roles too, or a second owner stored as
    // `"admin,owner"` counts as none.
    const owner = await insertTestUser();
    const org = await insertTestOrganization(owner.id);
    const second = await insertTestUser();
    await addTestMember(org.id, second.id, "admin,owner");

    const impact = await accountDeletionImpact(owner.id);
    expect(impact.blocking).toEqual([]);
  });

  it("does not block when someone else can still own it", async () => {
    // The control: "refuse whenever anyone else is present" would pass the test above.
    const owner = await insertTestUser();
    const org = await insertTestOrganization(owner.id);
    const second = await insertTestUser();
    await addTestMember(org.id, second.id, "owner");

    const impact = await accountDeletionImpact(owner.id);
    expect(impact.blocking).toEqual([]);
    expect(impact.abandoned).toEqual([]);
  });

  it("marks an organization the account is alone in as abandoned", async () => {
    const solo = await insertTestUser();
    const org = await insertTestOrganization(solo.id);

    const impact = await accountDeletionImpact(solo.id);
    expect(impact.blocking).toEqual([]);
    expect(impact.abandoned).toEqual([org.id]);
  });
});

/** An organization with its owner, a colleague active in it, and a pending invitation. */
async function seedInUse() {
  const owner = await insertTestUser();
  const org = await insertTestOrganization(owner.id);
  const colleague = await insertTestUser();
  await addTestMember(org.id, colleague.id, "editor");
  await db.insert(invitationTable).values({
    organizationId: org.id,
    email: "invited@test.dev",
    role: "editor",
    status: "pending",
    inviterId: owner.id,
    expiresAt: new Date(Date.now() + 60_000),
  });
  await db
    .insert(sessionTable)
    .values(createTestSession(colleague.id, { activeOrganizationId: org.id }));
  return { owner, org, colleague };
}

describe("deleteOrganizations", () => {
  beforeEach(resetDb);

  const live = async () =>
    (
      await db
        .select({ id: organizationTable.id })
        .from(organizationTable)
        .where(isNull(organizationTable.deletedAt))
    ).map((row) => row.id);

  it("deletes only what it was given", async () => {
    const solo = await insertTestUser();
    const abandoned = await insertTestOrganization(solo.id);
    const other = await insertTestUser();
    const kept = await insertTestOrganization(other.id);

    const deleted = await deleteOrganizations([abandoned.id]);
    expect(deleted.map((o) => o.id)).toEqual([abandoned.id]);
    expect(await live()).toEqual([kept.id]);
    // Asked again, it marks nothing.
    expect(await deleteOrganizations([abandoned.id])).toEqual([]);
  });

  it("makes the organization no one's at once, before its rows are purged", async () => {
    const { owner, org, colleague } = await seedInUse();

    await deleteOrganizations([org.id]);

    expect(await isOrganizationMember(owner.id, org.id)).toBe(false);
    expect(await memberRole(colleague.id, org.id)).toBeNull();
    expect(await initialOrganizationId(colleague.id)).toBeNull();
    expect((await accountDeletionImpact(owner.id)).abandoned).toEqual([]);
    expect(await db.select().from(memberTable)).toEqual([]);
    expect(await db.select().from(invitationTable)).toEqual([]);
    const [session] = await db
      .select({ active: sessionTable.activeOrganizationId })
      .from(sessionTable);
    expect(session?.active).toBeNull();
    // The row waits for the purge.
    expect(await db.select({ id: organizationTable.id }).from(organizationTable)).toHaveLength(1);
  });
});

describe("markDeleted", () => {
  beforeEach(resetDb);

  it("rolls the mark back with what it cleared, and the purge finds nothing", async () => {
    const { org, colleague } = await seedInUse();

    const refused = withTransaction(async (tx) => {
      expect((await markDeleted([org.id], tx)).map((o) => o.id)).toEqual([org.id]);
      throw new Error("rolled back");
    });
    await expect(refused).rejects.toThrow("rolled back");

    const [row] = await db
      .select({ deletedAt: organizationTable.deletedAt })
      .from(organizationTable)
      .where(eq(organizationTable.id, org.id));
    expect(row?.deletedAt).toBeNull();
    expect(await memberRole(colleague.id, org.id)).toBe("editor");
    expect(await db.select().from(invitationTable)).toHaveLength(1);
    const [session] = await db
      .select({ active: sessionTable.activeOrganizationId })
      .from(sessionTable);
    expect(session?.active).toBe(org.id);
    expect(await purgeDeletedOrganizations()).toBe(0);
  });

  it("marks only the live ones its filter keeps, read under their locks", async () => {
    const owner = await insertTestUser();
    const kept = await insertTestOrganization(owner.id);
    const dropped = await insertTestOrganization(owner.id);

    const marked = await withTransaction((tx) =>
      markDeleted([kept.id, dropped.id], tx, async (live) => live.filter((id) => id === kept.id)),
    );
    expect(marked.map((o) => o.id)).toEqual([kept.id]);
    expect(await purgeDeletedOrganizations()).toBe(1);
    expect(
      (await db.select({ id: organizationTable.id }).from(organizationTable)).map((o) => o.id),
    ).toEqual([dropped.id]);
  });
});

describe("purgeDeletedOrganizations", () => {
  beforeEach(resetDb);

  async function withEntries(entries: number) {
    const owner = await insertTestUser();
    const org = await insertTestOrganization(owner.id);
    await withTransaction((tx) =>
      recordAudits(
        Array.from({ length: entries }, () => ({
          grant: grantTo(org.id),
          action: "member.joined" as const,
          actor: null,
          targetType: "member" as const,
          metadata: { role: "editor" },
        })),
        tx,
      ),
    );
    return org;
  }

  it("purges a deleted organization's rows in batches, then the organization", async () => {
    const deleted = await withEntries(7);
    const kept = await withEntries(2);
    await deleteOrganizations([deleted.id]);

    expect(await purgeDeletedOrganizations(3)).toBe(1);

    const left = await db.select({ id: organizationTable.id }).from(organizationTable);
    expect(left.map((row) => row.id)).toEqual([kept.id]);
    const entries = await db.select({ org: auditLog.organizationId }).from(auditLog);
    expect(entries.every((row) => row.org === kept.id)).toBe(true);
    expect(entries.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps an organization whose rows a run's bound left, and deletes it once a later run drained them", async () => {
    const deleted = await withEntries(7);
    await deleteOrganizations([deleted.id]);
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      // Two batches of three a table: the audit log's seventh entry is left.
      expect(await purgeDeletedOrganizations(3, 1, 2)).toBe(0);
      expect(await live()).toEqual([deleted.id]);
      expect(await purgeDeletedOrganizations(3, 1, 2)).toBe(1);
    } finally {
      warn.mockRestore();
    }
    expect(await live()).toEqual([]);
    expect(await db.select().from(auditLog)).toEqual([]);
  });

  it("never purges a live organization, and does nothing once the work is done", async () => {
    const kept = await withEntries(2);
    const before = (await db.select().from(auditLog)).length;
    expect(await purgeDeletedOrganizations()).toBe(0);
    await deleteOrganizations([(await withEntries(1)).id]);
    expect(await purgeDeletedOrganizations()).toBe(1);
    expect(await purgeDeletedOrganizations()).toBe(0);
    expect(await live()).toEqual([kept.id]);
    expect((await db.select().from(auditLog)).length).toBe(before);
  });

  /**
   * Fork tables: an owned parent named to sort first, an owned child with no
   * cascade, and an unowned table that keeps a parent too.
   */
  async function withForkTables<T>(work: () => Promise<T>): Promise<T> {
    const drop = async () => {
      for (const table of ["purge_c_keeper", "purge_b_child", "purge_a_parent"])
        await db.execute(sql.raw(`drop table if exists ${table}`));
    };
    await drop();
    await db.execute(
      sql.raw(`create table purge_a_parent (id integer primary key,
        organization_id uuid not null references organization(id) on delete cascade)`),
    );
    await db.execute(
      sql.raw(`create table purge_b_child (id integer primary key,
        organization_id uuid not null references organization(id) on delete cascade,
        parent_id integer not null references purge_a_parent(id))`),
    );
    await db.execute(
      sql.raw(
        "create table purge_c_keeper (id integer primary key, parent_id integer not null references purge_a_parent(id))",
      ),
    );
    try {
      return await work();
    } finally {
      await drop();
    }
  }

  it("purges a table before the tables it references, and one organization it cannot purge stops no other", async () => {
    await withForkTables(async () => {
      const purged = await withEntries(1);
      const stuck = await withEntries(1);
      await db.execute(sql`insert into purge_a_parent values (1, ${purged.id}), (2, ${stuck.id})`);
      await db.execute(sql`insert into purge_b_child values (1, ${purged.id}, 1)`);
      // Kept by a row no organization owns: its purge fails, every time.
      await db.execute(sql`insert into purge_c_keeper values (1, 2)`);
      await deleteOrganizations([stuck.id]);
      await deleteOrganizations([purged.id]);

      const reports: string[] = [];
      const error = spyOn(console, "error").mockImplementation((line: unknown) => {
        reports.push(String(line));
      });
      let removed = 0;
      try {
        removed = await purgeDeletedOrganizations();
      } finally {
        error.mockRestore();
      }

      expect(removed).toBe(1);
      expect(await live()).toEqual([stuck.id]);
      expect(
        reports.filter((line) => line.includes("an organization was not purged")),
      ).toHaveLength(1);
    });
  });

  it("leaves an organization it failed to purge for a while, so it takes no other's place", async () => {
    await withForkTables(async () => {
      const stuck = await withEntries(1);
      const waiting = await withEntries(1);
      await db.execute(sql`insert into purge_a_parent values (2, ${stuck.id})`);
      await db.execute(sql`insert into purge_c_keeper values (1, 2)`);
      // The stuck one asked first: the oldest request, at the head of every run.
      await deleteOrganizations([stuck.id]);
      await deleteOrganizations([waiting.id]);
      // A minute apart: requests in one tick tie, and the tie goes to a random UUID.
      await db
        .update(organizationTable)
        .set({ deletedAt: sql`now() - interval '1 minute'` })
        .where(eq(organizationTable.id, stuck.id));

      const error = spyOn(console, "error").mockImplementation(() => {});
      try {
        // A run with room for one: the stuck one fails, then waits its turn.
        expect(await purgeDeletedOrganizations(BATCH_SIZE, 1)).toBe(0);
        expect(await purgeDeletedOrganizations(BATCH_SIZE, 1)).toBe(1);
        expect(await live()).toEqual([stuck.id]);
        // Once the wait has passed, by the database's clock, it is tried again.
        await db
          .update(organizationTable)
          .set({ purgeFailedAt: sql`now() - interval '2 hours'` })
          .where(eq(organizationTable.id, stuck.id));
        await db.execute(sql`delete from purge_c_keeper`);
        expect(await purgeDeletedOrganizations(BATCH_SIZE, 1)).toBe(1);
      } finally {
        error.mockRestore();
      }
      expect(await live()).toEqual([]);
    });
  });

  const live = async () =>
    (await db.select({ id: organizationTable.id }).from(organizationTable)).map((row) => row.id);
});

describe("initialOrganizationId", () => {
  beforeEach(resetDb);
  afterEach(() => setSystemTime());

  it("AUTH-11: answers the organization used last while held, else the first by name, or null", async () => {
    const user = await insertTestUser();
    expect(await initialOrganizationId(user.id)).toBeNull();
    const zeta = await insertTestOrganization(user.id, "owner", { name: "Zeta" });
    const alpha = await insertTestOrganization(user.id, "editor", { name: "Alpha" });
    expect(await initialOrganizationId(user.id)).toBe(alpha.id);
    await db
      .update(userTable)
      .set({ lastOrganizationId: zeta.id })
      .where(eq(userTable.id, user.id));
    expect(await initialOrganizationId(user.id)).toBe(zeta.id);
  });

  it("answers the same organization every time when their names tie", async () => {
    const user = await insertTestUser();
    const organizations = [];
    for (let i = 0; i < 4; i++)
      organizations.push(await insertTestOrganization(user.id, "editor", { name: "Same" }));
    // The tie-break is the organization's id, so the first by id is the answer.
    const expected = organizations.map((org) => org.id).sort()[0];
    for (let i = 0; i < 3; i++) expect(await initialOrganizationId(user.id)).toBe(expected ?? "");
  });
});
