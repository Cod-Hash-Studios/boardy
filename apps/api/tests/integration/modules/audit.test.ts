import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { AuditJob } from "@app/types";
import type { AuditEntryDTO } from "@app/types/modules/audit/dto";
import { eq } from "drizzle-orm";
import { auditLog, user as userTable } from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import {
  personActor,
  recordAudit,
  recordAuditSafely,
  scrubAuditPersonalData,
} from "../../../src/modules/audit";
import { purgeAuditEntriesOlderThan, scrubAuditActor } from "../../../src/modules/audit/queries";
import { expectCursorPage, expectFail } from "../../helpers/assertions";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  grantTo,
  insertTestOrganization,
  insertTestUser,
} from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { GET, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";
import { auditIsolation } from "./audit.isolation";

const app = createTestApp();

/** Writes `member.joined`, an action every product keeps, so this file compiles in any fork. */
async function write(
  organizationId: string,
  actor: { id: string; label: string; impersonatedBy?: string | null } | null,
  role = "editor",
) {
  await withTransaction((tx) =>
    recordAudit(
      {
        grant: grantTo(organizationId),
        action: "member.joined",
        actor:
          actor &&
          personActor({ id: actor.id, name: actor.label, email: "" }, actor.impersonatedBy),
        targetType: "member",
        targetId: crypto.randomUUID(),
        metadata: { role },
      },
      tx,
    ),
  );
}

describe("audit log", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  describe("GET /api/v1/audit", () => {
    it("accepts a comma-separated role, as Better Auth writes it", async () => {
      const { org } = await signInMember(["editor", "admin"]);
      await write(org.id, null);
      // A member row may hold several roles: matching the whole string would
      // read "member,admin" as neither.
      const { status } = await GET(app, "/api/v1/audit", withAuth());
      expect(status).toBe(200);
    });

    it("returns the newest entries first, UI-ready", async () => {
      const { user, org } = await signInMember();
      await write(org.id, { id: user.id, label: user.name }, "First");
      await write(org.id, { id: user.id, label: user.name }, "Second");

      const { json } = await GET(app, "/api/v1/audit", withAuth());
      expectCursorPage<AuditEntryDTO>(json);
      expect(json.data).toHaveLength(2);
      expect(json.data[0]?.metadata).toEqual({ role: "Second" });
      expect(json.data[0]?.actor).toEqual({
        kind: "person",
        id: user.id,
        label: user.name,
        impersonated: false,
      });
      expect(json.data[0]?.action).toBe("member.joined");
      // ISO strings, not Date objects: the DTO is the wire format.
      expect(typeof json.data[0]?.createdAt).toBe("string");
    });

    it("pages the entries of one transaction in the order they were written, newest first", async () => {
      const { user, org } = await signInMember();
      const actor = personActor(user, null);
      // One transaction shares one `now()`, so only the write order tells them apart.
      await withTransaction(async (tx) => {
        for (const role of ["E0", "E1", "E2", "E3", "E4"]) {
          await recordAudit(
            {
              grant: grantTo(org.id),
              action: "member.joined",
              actor,
              targetType: "member",
              targetId: crypto.randomUUID(),
              metadata: { role },
            },
            tx,
          );
        }
      });

      const seen: unknown[] = [];
      let cursor: string | null = null;
      for (let pages = 0; pages < 10; pages++) {
        const query: string = cursor ? `?limit=2&cursor=${cursor}` : "?limit=2";
        const { json } = await GET(app, `/api/v1/audit${query}`, withAuth());
        expectCursorPage<AuditEntryDTO>(json);
        seen.push(...json.data.map((entry) => (entry.metadata as { role: string }).role));
        cursor = json.page.nextCursor;
        if (!cursor) break;
      }
      expect(seen).toEqual(["E4", "E3", "E2", "E1", "E0"]);
    });

    it("refuses a cursor written for other filters", async () => {
      const { user, org } = await signInMember();
      await write(org.id, { id: user.id, label: user.name });
      await write(org.id, { id: user.id, label: user.name });
      const first = await GET(app, "/api/v1/audit?limit=1", withAuth());
      expectCursorPage<AuditEntryDTO>(first.json);
      const { status, json } = await GET(
        app,
        `/api/v1/audit?limit=1&action=member.joined&cursor=${first.json.page.nextCursor}`,
        withAuth(),
      );
      expect(status).toBe(400);
      expectFail(json, "INVALID_CURSOR");
    });

    it("filters by action and by actor", async () => {
      const { user, org } = await signInMember();
      const colleague = await insertTestUser();
      await addTestMember(org.id, colleague.id);
      await write(org.id, { id: user.id, label: user.name });
      await withTransaction((tx) =>
        recordAudit(
          {
            grant: grantTo(org.id),
            action: "member.removed",
            actor: personActor(colleague, null),
            targetType: "member",
            targetId: crypto.randomUUID(),
            metadata: { role: "editor" },
          },
          tx,
        ),
      );

      const byAction = await GET(
        app,
        "/api/v1/audit",
        withAuth({ query: { action: "member.removed" } }),
      );
      expectCursorPage<AuditEntryDTO>(byAction.json);
      expect(byAction.json.data).toHaveLength(1);

      const byActor = await GET(app, "/api/v1/audit", withAuth({ query: { actorId: user.id } }));
      expectCursorPage<AuditEntryDTO>(byActor.json);
      expect(byActor.json.data).toHaveLength(1);
      expect(byActor.json.data[0]?.actor).toMatchObject({ kind: "person", id: user.id });
    });

    it("rejects an action that is not in the registry", async () => {
      await signInMember();
      const { status, json } = await GET(
        app,
        "/api/v1/audit",
        withAuth({ query: { action: "member.exfiltrated" } }),
      );
      expect(status).toBe(400);
      expectFail(json, "VALIDATION_ERROR");
    });
  });

  describeIsolation(auditIsolation);

  describe("recordAudit", () => {
    it("rolls back the change it was recording when the entry cannot be written", async () => {
      const { user, org } = await signInMember();

      // Entry first, then the failure: a log outside the transaction would keep it.
      const attempt = withTransaction(async (tx) => {
        await recordAudit(
          {
            grant: grantTo(org.id),
            action: "member.joined",
            actor: personActor(user, null),
            targetType: "member",
            targetId: crypto.randomUUID(),
            metadata: { role: "fine" },
          },
          tx,
        );
        throw new Error("the business write failed");
      });

      await expect(attempt).rejects.toThrow("the business write failed");
      expect(await db.select().from(auditLog)).toHaveLength(0);

      // The control: a writer that records nothing would pass the assertion above.
      await withTransaction(async (tx) => {
        await recordAudit(
          {
            grant: grantTo(org.id),
            action: "member.joined",
            actor: personActor(user, null),
            targetType: "member",
            targetId: crypto.randomUUID(),
            metadata: { role: "committed" },
          },
          tx,
        );
      });
      expect(await db.select().from(auditLog)).toHaveLength(1);
    });
  });

  describe("recordAuditSafely", () => {
    it("reports a lost entry without the values the failed statement was bound to", async () => {
      // A missing organization fails the foreign key, and Drizzle's error lists
      // every bound parameter, the invited address among them.
      const logged: string[] = [];
      const spy = spyOn(console, "error").mockImplementation((line: unknown) => {
        logged.push(String(line));
      });
      try {
        await recordAuditSafely({
          grant: grantTo(crypto.randomUUID()),
          action: "member.invited",
          actor: null,
          targetType: "invitation",
          targetId: crypto.randomUUID(),
          metadata: { email: "invitee@example.test", role: "editor" },
        });
      } finally {
        spy.mockRestore();
      }

      expect(logged).toHaveLength(1);
      expect(logged[0]).toContain("audit entry lost");
      expect(logged[0]).toContain('insert into \\"audit_log\\"');
      expect(logged[0]).not.toContain("invitee@example.test");
    });
  });

  describe("actors", () => {
    it("answers each kind of actor as it was recorded", async () => {
      const { user, org } = await signInMember();
      const operator = await insertTestUser({ name: "Oscar" });
      const record = (actor: Parameters<typeof recordAudit>[0]["actor"], email: string) =>
        withTransaction((tx) =>
          recordAudit(
            {
              grant: grantTo(org.id),
              action: "member.invitation_cancelled",
              actor,
              targetType: "invitation",
              targetId: crypto.randomUUID(),
              metadata: { email },
            },
            tx,
          ),
        );
      await record({ kind: "operator", id: operator.id, label: "Oscar" }, "operator@example.test");
      await record({ kind: "job", job: "cleanup" }, "job@example.test");
      await record(null, "nobody@example.test");
      await write(org.id, { id: user.id, label: user.name });

      const { json } = await GET(app, "/api/v1/audit", withAuth());
      expectCursorPage<AuditEntryDTO>(json);
      expect(json.data.map((entry) => entry.actor)).toEqual([
        { kind: "person", id: user.id, label: user.name, impersonated: false },
        null,
        { kind: "job", job: "cleanup" },
        { kind: "operator", id: operator.id, label: "Oscar" },
      ]);
    });
  });

  describe("impersonation", () => {
    it("records the operator behind an impersonated actor", async () => {
      // An impersonated session is the other user's: without `impersonatedBy`
      // the entry names only the person the operator acted as.
      const { user, org } = await signInMember();
      const operator = await insertTestUser({ name: "Operator" });

      await withTransaction((tx) =>
        recordAudit(
          {
            grant: grantTo(org.id),
            action: "member.removed",
            actor: personActor(user, operator.id),
            targetType: "member",
            targetId: crypto.randomUUID(),
            metadata: { role: "admin" },
          },
          tx,
        ),
      );

      const { json } = await GET(app, "/api/v1/audit", withAuth());
      expectCursorPage<AuditEntryDTO>(json);
      // The entry says an operator acted. Which operator stays in the row.
      expect(json.data[0]?.actor).toEqual({
        kind: "person",
        id: user.id,
        label: user.name,
        impersonated: true,
      });
      const [row] = await db.select().from(auditLog);
      expect(row?.impersonatedBy).toBe(operator.id);
    });

    it("still says it was impersonated once the operator's account is gone", async () => {
      // Deleting the operator nulls `impersonatedBy`; without the flag the
      // entry would then read as the actor's own.
      const { user, org } = await signInMember();
      const operator = await insertTestUser({ name: "Operator" });
      await write(org.id, { id: user.id, label: user.name, impersonatedBy: operator.id });
      await db.delete(userTable).where(eq(userTable.id, operator.id));

      const { json } = await GET(app, "/api/v1/audit", withAuth());
      expectCursorPage<AuditEntryDTO>(json);
      expect(json.data[0]?.actor).toMatchObject({ kind: "person", impersonated: true });
      const [row] = await db.select().from(auditLog);
      expect(row?.impersonatedBy).toBeNull();
    });

    it("leaves it null for an ordinary action", async () => {
      // The control: a field that is always set says nothing.
      const { user, org } = await signInMember();
      await write(org.id, { id: user.id, label: user.name });
      const { json } = await GET(app, "/api/v1/audit", withAuth());
      expectCursorPage<AuditEntryDTO>(json);
      expect(json.data[0]?.actor).toMatchObject({ kind: "person", impersonated: false });
      const [row] = await db.select().from(auditLog);
      expect(row?.impersonatedBy).toBeNull();
    });
  });

  describe("erasure and retention", () => {
    it("scrubs the actor's label in every organization, and keeps the entries", async () => {
      const person = await insertTestUser();
      const orgA = await insertTestOrganization(person.id);
      const orgB = await insertTestOrganization(person.id);
      await write(orgA.id, { id: person.id, label: person.name });
      await write(orgB.id, { id: person.id, label: person.name });

      const scrubbed = await scrubAuditActor(person.id);
      expect(scrubbed).toBe(2);

      const rows = await db.select().from(auditLog);
      expect(rows).toHaveLength(2);
      expect(rows.map((row) => row.actorLabel)).toEqual([null, null]);
      // The foreign key nulls the id when the account row goes. The name leaves now.
      expect(rows.every((row) => row.actorId === person.id)).toBe(true);
    });

    it("erases the address of somebody who was invited, not only of the actor", async () => {
      // The actor scrub does not reach the invitee's email in `metadata`.
      const inviter = await insertTestUser();
      const org = await insertTestOrganization(inviter.id);
      const invitee = await insertTestUser({ email: "erase-me@example.com" });
      await withTransaction((tx) =>
        recordAudit(
          {
            grant: grantTo(org.id),
            action: "member.invited",
            actor: personActor(inviter, null),
            targetType: "invitation",
            targetId: crypto.randomUUID(),
            metadata: { email: invitee.email, role: "editor" },
          },
          tx,
        ),
      );

      const scrubbed = await scrubAuditPersonalData({ id: invitee.id, email: invitee.email });
      expect(scrubbed).toBe(1);

      const [row] = await db.select().from(auditLog);
      if (!row) throw new Error("the entry should have survived the scrub");
      // The entry survives without the address: deleting it would erase the inviter's action.
      expect(row.action).toBe("member.invited");
      expect(row.metadata).toEqual({ email: "[erased]", role: "editor" });
    });

    it("leaves other people's entries alone", async () => {
      const person = await insertTestUser();
      const other = await insertTestUser();
      const org = await insertTestOrganization(person.id);
      await addTestMember(org.id, other.id);
      await write(org.id, { id: person.id, label: person.name });
      await write(org.id, { id: other.id, label: other.name });

      await scrubAuditActor(person.id);
      const [kept] = await db.select().from(auditLog).where(eq(auditLog.actorId, other.id));
      expect(kept?.actorLabel).toBe(other.name);
    });

    it("purges entries older than the cutoff and keeps the rest", async () => {
      const { user, org } = await signInMember();
      await write(org.id, { id: user.id, label: user.name }, "Recent");
      const [old] = await db
        .insert(auditLog)
        .values({
          organizationId: org.id,
          actorKind: "person",
          actorId: user.id,
          actorLabel: user.name,
          action: "member.joined",
          targetType: "member",
          targetId: crypto.randomUUID(),
          metadata: { role: "guest-ancient" },
          createdAt: new Date("2020-01-01T00:00:00Z"),
        })
        .returning({ id: auditLog.id });

      const purged = await purgeAuditEntriesOlderThan({ days: 365 });
      expect(purged).toBe(1);
      const remaining = await db.select().from(auditLog);
      expect(remaining).toHaveLength(1);
      expect(remaining[0]?.metadata).toEqual({ role: "Recent" });
      // And the row that went is the one that should have.
      expect(remaining.map((row) => row.id)).not.toContain(old?.id);
    });

    it("drains a backlog larger than one batch", async () => {
      // The purge loops until a batch comes back short. A batch of 3 against 7
      // rows runs three times, so an unconditional `break` fails here.
      const { user, org } = await signInMember();
      const ancient = new Date("2019-01-01T00:00:00Z");
      await db.insert(auditLog).values(
        Array.from({ length: 7 }, () => ({
          organizationId: org.id,
          actorKind: "person" as const,
          actorId: user.id,
          actorLabel: user.name,
          action: "member.joined" as const,
          targetType: "member" as const,
          targetId: crypto.randomUUID(),
          metadata: { role: "editor" },
          createdAt: ancient,
        })),
      );
      await write(org.id, { id: user.id, label: user.name }, "kept");

      const purged = await purgeAuditEntriesOlderThan(
        { days: 365 },
        {
          batchSize: 3,
        },
      );
      expect(purged).toBe(7);
      const remaining = await db.select().from(auditLog);
      expect(remaining).toHaveLength(1);
      expect(remaining[0]?.metadata).toEqual({ role: "kept" });
    });
  });
});

describe("the columns that record who acted", () => {
  beforeEach(resetDb);

  /** Writes one entry's actor columns as they are, bypassing `recordAudit()`. */
  async function refusalOf(actor: Partial<typeof auditLog.$inferInsert>): Promise<string | null> {
    const owner = await insertTestUser();
    const org = await insertTestOrganization(owner.id);
    return db
      .insert(auditLog)
      .values({
        organizationId: org.id,
        action: "member.joined",
        targetType: "member",
        metadata: { role: "editor" },
        ...actor,
      })
      .then(
        () => null,
        (error: { cause?: { code?: string } }) => error.cause?.code ?? "unknown",
      );
  }

  it("hold together as the kind says", async () => {
    const person = await insertTestUser();
    expect(
      await refusalOf({ actorKind: "person", actorId: person.id, actorLabel: "Ada" }),
    ).toBeNull();
    expect(
      await refusalOf({ actorKind: "operator", actorId: person.id, actorLabel: "Ada" }),
    ).toBeNull();
    expect(await refusalOf({ actorKind: "job", actorJob: "cleanup" })).toBeNull();
    expect(await refusalOf({ actorKind: null })).toBeNull();
    // A person whose account is gone keeps the entry, its id nulled.
    expect(await refusalOf({ actorKind: "person", actorId: null, actorLabel: null })).toBeNull();
  });

  it("refuse an entry whose columns contradict its kind", async () => {
    const person = await insertTestUser();
    const refused = [
      { actorKind: "job" as const },
      { actorKind: "job" as const, actorJob: "cleanup" as const, actorId: person.id },
      { actorKind: null, actorId: person.id },
      { actorKind: null, actorLabel: "Ada" },
      { actorKind: null, actorJob: "cleanup" as const },
      { actorKind: "person" as const, actorId: person.id, actorJob: "cleanup" as const },
      { actorKind: "operator" as const, actorId: person.id, actorJob: "cleanup" as const },
    ];
    for (const actor of refused) expect(await refusalOf(actor)).toBe("23514");
  });

  it("refuse a job AUDIT_JOBS does not name", async () => {
    expect(await refusalOf({ actorKind: "job", actorJob: "nightly" as unknown as AuditJob })).toBe(
      "23514",
    );
  });
});
