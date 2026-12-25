import { beforeEach, describe, expect, it } from "bun:test";
import {
  account,
  auditLog,
  notificationDeliveries,
  notifications,
  session,
} from "../../../../src/db/schema";
import { exportPerson } from "../../../../src/modules/auth";
import { db, resetDb } from "../../../helpers/db";
import {
  createTestSession,
  insertTestOrganization,
  insertTestUser,
} from "../../../helpers/factories";

/** A person's export for their access request. */
describe("a person's export", () => {
  beforeEach(() => resetDb());

  /** Two people of one organization, each with a session, a notification, its delivery and an entry. */
  async function twoPeople() {
    const alice = await insertTestUser();
    const bob = await insertTestUser();
    const org = await insertTestOrganization(alice.id);
    await insertTestOrganization(bob.id, "owner", { id: crypto.randomUUID() });
    for (const person of [alice, bob]) {
      await db
        .insert(session)
        .values(createTestSession(person.id, { token: `secret-${person.id}` }));
      const [notice] = await db
        .insert(notifications)
        .values({ userId: person.id, type: "broadcast_sent", params: {}, inInbox: true })
        .returning({ id: notifications.id });
      if (!notice) throw new Error("an insert answers its row");
      await db
        .insert(notificationDeliveries)
        .values({ notificationId: notice.id, channel: "email", priority: 1, status: "sent" });
      await db.insert(auditLog).values({
        organizationId: org.id,
        actorKind: "person",
        actorId: person.id,
        actorLabel: person.name,
        action: "organization.created",
        targetType: "organization",
        metadata: { name: org.name },
      });
    }
    await db.insert(account).values({
      id: crypto.randomUUID(),
      accountId: alice.id,
      providerId: "credential",
      userId: alice.id,
      password: "hashed-secret",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    // Bob's session while he impersonated Alice is Alice's, never Bob's.
    await db
      .insert(session)
      .values(
        createTestSession(alice.id, { token: "secret-impersonation", impersonatedBy: bob.id }),
      );
    return { alice, bob };
  }

  it("holds the person's rows and those they wrote, no one else's, and no secret", async () => {
    const { alice, bob } = await twoPeople();
    const exported = await exportPerson(alice.email.toUpperCase());
    const text = JSON.stringify(exported);

    expect(exported.person).toBe(alice.id);
    expect(Object.keys(exported.tables).sort()).toEqual([
      "account",
      "audit_log",
      "member",
      "notification_deliveries",
      "notifications",
      "session",
      "user",
    ]);
    expect(exported.tables.user?.map((row) => row.email)).toEqual([alice.email]);
    expect(exported.tables.session).toHaveLength(2);
    expect(exported.tables.audit_log?.map((row) => row.actor_id)).toEqual([alice.id]);
    expect(exported.tables.notification_deliveries).toHaveLength(1);
    expect(text).not.toContain(bob.email);
    for (const secret of [`secret-${alice.id}`, "secret-impersonation", "hashed-secret"])
      expect(text).not.toContain(secret);

    // Bob's export does not carry the session he impersonated Alice in.
    const his = await exportPerson(bob.email);
    expect(his.tables.session?.map((row) => row.user_id)).toEqual([bob.id]);
  });

  it("refuses an address no account holds", async () => {
    const refused = await exportPerson("nobody@test.dev").then(
      () => "exported",
      (error: Error) => error.message,
    );
    expect(refused).toBe("no account holds nobody@test.dev");
  });
});
