import { beforeEach, describe, expect, it } from "bun:test";
import { type ApiResponse, LIMITS } from "@app/types";
import type { NotificationPreferencesDTO } from "@app/types/modules/notifications/dto";
import { eq, sql } from "drizzle-orm";
import { rawRows } from "../../../src/db/returning";
import {
  invitation,
  notificationDeliveries,
  notificationPreferences,
  notificationSettings,
  notifications,
  user,
} from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { JOBS_SCHEMA, migrateJobs } from "../../../src/integrations/pg-boss";
import { deliverNotificationJob, notify } from "../../../src/modules/notifications";
import { listInbox, updatePreferences } from "../../../src/modules/notifications/service";
import { inboxSummary } from "../../../src/modules/notifications/summary";
import { expectFail } from "../../helpers/assertions";
import { clearTestUser, setTestUser, useRealAuth } from "../../helpers/auth-mock";
import { countStatements, db, jobsConnection, resetDb } from "../../helpers/db";
import {
  createTestSession,
  grantTo,
  insertTestOrganization,
  insertTestUser,
  removeMembership,
  type TestUser,
} from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { sendsJobs } from "../../helpers/jobs";
import { PROBE_REGISTRY, PROBE_TYPE, probeParams } from "../../helpers/notifications";
import { RealAuthClient } from "../../helpers/real-auth";
import { GET, PATCH, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";
import { notificationsIsolation } from "./notifications.isolation";

/** The core on the tests' own `PROBE_TYPE`. The example's type is `notifications-example.test.ts`'s. */

const app = createTestApp();

type Answer = ApiResponse<NotificationPreferencesDTO>;

const atRevision = (revision: number) => withAuth({ headers: { "If-Match": `"${revision}"` } });

const queued = async () =>
  rawRows<{ data: { notificationId: string } }>(
    await db.execute(
      sql`select data from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${deliverNotificationJob.name}`,
    ),
  ).map((row) => row.data.notificationId);

/** A probe's notification for `person`, in `organizationId`'s name, through the door. */
function probeFor(person: TestUser, organizationId: string, extra: { dedupeKey?: string } = {}) {
  return withTransaction((tx) =>
    notify(
      PROBE_TYPE,
      { to: person.id, grant: grantTo(organizationId), params: probeParams(), ...extra },
      tx,
      PROBE_REGISTRY,
    ),
  );
}

/** A row written as an older release, or a bug, would have left it. */
async function rawNotification(
  userId: string,
  values: Partial<typeof notifications.$inferInsert> = {},
) {
  const [row] = await db
    .insert(notifications)
    .values({
      userId,
      type: PROBE_TYPE,
      params: { subjectId: "00000000-0000-4000-8000-000000000002", label: "Raw" },
      inInbox: true,
      ...values,
    })
    .returning();
  if (!row) throw new Error("an insert answers its row");
  return row;
}

const inbox = (userId: string, limit = 20, cursor?: string) =>
  listInbox(userId, "en", { limit, ...(cursor ? { cursor } : {}) }, PROBE_REGISTRY);

sendsJobs([deliverNotificationJob.name]);

beforeEach(async () => {
  await resetDb();
  await migrateJobs(jobsConnection(), [deliverNotificationJob.name]);
  clearTestUser();
});

async function member(locale = "en") {
  const person = await insertTestUser({ locale });
  const org = await insertTestOrganization(person.id);
  await setTestUser(person);
  return { person, org };
}

describe("notify()", () => {
  it("writes a row and its delivery's job, once per key", async () => {
    const { person, org } = await member();
    const [first] = await probeFor(person, org.id, { dedupeKey: "k" });
    expect(await probeFor(person, org.id, { dedupeKey: "k" })).toEqual([]);
    expect(await db.select({ id: notifications.id }).from(notifications)).toEqual([
      { id: first as string },
    ]);
    expect(await queued()).toEqual([first as string]);
  });

  it("writes neither the row nor its job when the change rolls back", async () => {
    const { person, org } = await member();
    const failed = await withTransaction(async (tx) => {
      await notify(
        PROBE_TYPE,
        { to: person.id, grant: grantTo(org.id), params: probeParams() },
        tx,
        PROBE_REGISTRY,
      );
      throw new Error("the change rolls back");
    }).catch((error: Error) => error.message);
    expect(failed).toBe("the change rolls back");
    expect(await db.select().from(notifications)).toEqual([]);
    expect(await queued()).toEqual([]);
  });

  it("refuses a recipient outside its organization, and parameters its type refuses", async () => {
    const { org } = await member();
    const stranger = await insertTestUser();
    await expect(probeFor(stranger, org.id)).rejects.toThrow(/outside its organization/);
    const { person } = await member();
    await expect(
      withTransaction((tx) =>
        notify(
          PROBE_TYPE,
          {
            to: person.id,
            params: {
              subjectId: "not-an-id",
              label: "x".repeat(LIMITS.notificationTextParam + 1),
            } as never,
          },
          tx,
          PROBE_REGISTRY,
        ),
      ),
    ).rejects.toThrow();
    expect(await db.select().from(notifications)).toEqual([]);
  });

  it("keeps a row out of the inbox when its person turned in-app off", async () => {
    const { person, org } = await member();
    await db
      .insert(notificationPreferences)
      .values({ userId: person.id, type: PROBE_TYPE, channel: "in_app", enabled: false });
    await probeFor(person, org.id);
    const [row] = await db.select().from(notifications);
    expect(row?.inInbox).toBe(false);
    expect((await inbox(person.id)).items).toEqual([]);
  });
});

describe("the inbox", () => {
  it("answers the person's rows, newest first, in their language, a page at a time", async () => {
    const { person, org } = await member();
    await rawNotification((await insertTestUser()).id);
    for (let i = 0; i < 3; i += 1) await probeFor(person, org.id, { dedupeKey: String(i) });

    const first = await inbox(person.id, 2);
    expect(first.items).toHaveLength(2);
    expect(first.items[0]).toMatchObject({
      type: PROBE_TYPE,
      title: "Probe happened (en)",
      body: "Plan happened (en).",
      link: "/account",
      organizationId: org.id,
      readAt: null,
    });
    const next = await inbox(person.id, 2, first.nextCursor ?? "");
    expect(next.items).toHaveLength(1);
    expect(next.nextCursor).toBeNull();
  });

  it("reads one row and five in the same number of statements", async () => {
    const { person, org } = await member();
    await probeFor(person, org.id, { dedupeKey: "a" });
    const one = await countStatements(() => inbox(person.id));
    for (const key of ["b", "c", "d", "e"]) await probeFor(person, org.id, { dedupeKey: key });
    const five = await countStatements(() => inbox(person.id));
    expect(one).toBeGreaterThan(0);
    expect(five).toBe(one);
  });

  it("hides, and leaves out of the badge, a row of an organization left, of a type removed, or of parameters its type refuses", async () => {
    const { person, org } = await member();
    const kept = await rawNotification(person.id);
    await rawNotification(person.id, { organizationId: org.id, dedupeKey: "left" });
    await rawNotification(person.id, { type: "type_since_removed" });
    await rawNotification(person.id, { params: { subjectId: 42 }, dedupeKey: "shape" });
    await removeMembership(person.id, org.id);

    expect((await inbox(person.id)).items.map((row) => row.id)).toEqual([kept.id]);
    expect(await inboxSummary(person.id, PROBE_REGISTRY)).toEqual({ unread: 1, capped: false });
  });

  it("fills a page past the rows it hides, never short while more stand behind them", async () => {
    const { person } = await member();
    const older = await rawNotification(person.id, { dedupeKey: "older" });
    for (let i = 0; i < 5; i += 1)
      await rawNotification(person.id, { type: "type_since_removed", dedupeKey: String(i) });
    const newer = await rawNotification(person.id, { dedupeKey: "newer" });

    const page = await inbox(person.id, 2);
    expect(page.items.map((row) => row.id)).toEqual([newer.id, older.id]);
    expect(page.nextCursor).toBeNull();
  });

  it("counts the unread rows up to the cap", async () => {
    const { person } = await member();
    await db.insert(notifications).values(
      Array.from({ length: LIMITS.unreadCountCap + 2 }, (_, i) => ({
        userId: person.id,
        type: PROBE_TYPE,
        params: { subjectId: "00000000-0000-4000-8000-000000000002", label: String(i) },
        inInbox: true,
      })),
    );
    expect(await inboxSummary(person.id, PROBE_REGISTRY)).toEqual({
      unread: LIMITS.unreadCountCap,
      capped: true,
    });
  });
});

describe("POST /api/v1/notifications/read and /{id}/opened", () => {
  it("marks the caller's rows read, never another person's", async () => {
    const { person } = await member();
    const mine = await rawNotification(person.id);
    const theirs = await rawNotification((await insertTestUser()).id);
    const read = await POST(
      app,
      "/api/v1/notifications/read",
      { ids: [mine.id, theirs.id] },
      withAuth(),
    );
    expect(read.status).toBe(204);
    const rows = await db
      .select({ id: notifications.id, readAt: notifications.readAt })
      .from(notifications);
    expect(rows.find((row) => row.id === mine.id)?.readAt).not.toBeNull();
    expect(rows.find((row) => row.id === theirs.id)?.readAt).toBeNull();

    await rawNotification(person.id, { dedupeKey: "second" });
    expect((await POST(app, "/api/v1/notifications/read", { all: true }, withAuth())).status).toBe(
      204,
    );
    expect(await inboxSummary(person.id, PROBE_REGISTRY)).toEqual({ unread: 0, capped: false });
  });

  it("refuses a body naming neither ids nor all", async () => {
    await member();
    const { status, json } = await POST(app, "/api/v1/notifications/read", {}, withAuth());
    expect(status).toBe(400);
    expectFail(json, "VALIDATION_ERROR");
  });

  it("answers 404 for another person's notification, and marks the caller's own opened and read", async () => {
    const { person } = await member();
    const theirs = await rawNotification((await insertTestUser()).id);
    const refused = await POST(
      app,
      `/api/v1/notifications/${theirs.id}/opened`,
      { channel: "in_app" },
      withAuth(),
    );
    expect(refused.status).toBe(404);
    expectFail(refused.json, "NOTIFICATION_NOT_FOUND");

    const mine = await rawNotification(person.id);
    const opened = await POST(
      app,
      `/api/v1/notifications/${mine.id}/opened`,
      { channel: "in_app" },
      withAuth(),
    );
    expect(opened.status).toBe(204);
    const [row] = await db.select().from(notifications).where(eq(notifications.id, mine.id));
    expect(row?.readAt).not.toBeNull();
  });

  it("opens a push of a row kept out of the inbox, the in-app choice off", async () => {
    const { person } = await member();
    const outside = await rawNotification(person.id, { inInbox: false });
    await db.insert(notificationDeliveries).values({
      notificationId: outside.id,
      channel: "push",
      priority: 1,
      status: "sent",
    });
    const opened = await POST(
      app,
      `/api/v1/notifications/${outside.id}/opened`,
      { channel: "push" },
      withAuth(),
    );
    expect(opened.status).toBe(204);
    const [delivery] = await db.select().from(notificationDeliveries);
    expect(delivery?.status).toBe("opened");
  });

  it("refuses an operator acting as the person", async () => {
    const operator = await insertTestUser({ role: "admin" });
    const person = await insertTestUser();
    await setTestUser(person, createTestSession(person.id, { impersonatedBy: operator.id }));
    const mine = await rawNotification(person.id);
    const read = await POST(app, "/api/v1/notifications/read", { ids: [mine.id] }, withAuth());
    expect(read.status).toBe(403);
    expectFail(read.json, "FORBIDDEN");
  });
});

describe("the person's choices", () => {
  it("writes a choice that differs from its default, and none that does not", async () => {
    const { person } = await member();
    const reader = { userId: person.id, impersonatedBy: null };
    const off = await updatePreferences(
      reader,
      "en",
      { revision: 1 },
      { channels: [{ type: PROBE_TYPE, channel: "push", enabled: false }] },
      PROBE_REGISTRY,
    );
    expect(off.types[0]?.channels).toContainEqual({
      channel: "push",
      enabled: false,
      mandatory: false,
    });
    expect(await db.select().from(notificationPreferences)).toEqual([
      { userId: person.id, type: PROBE_TYPE, channel: "push", enabled: false },
    ]);
    await updatePreferences(
      reader,
      "en",
      { revision: off.revision },
      { channels: [{ type: PROBE_TYPE, channel: "push", enabled: true }] },
      PROBE_REGISTRY,
    );
    expect(await db.select().from(notificationPreferences)).toEqual([]);
  });

  it("changes the quiet hours against the revision read", async () => {
    await member();
    const changed = await PATCH(
      app,
      "/api/v1/notifications/preferences",
      { timeZone: "Europe/Paris", quietFrom: 1320, quietTo: 420 },
      atRevision(1),
    );
    expect(changed.status).toBe(200);
    const stale = await PATCH(
      app,
      "/api/v1/notifications/preferences",
      { timeZone: null },
      atRevision(1),
    );
    expect(stale.status).toBe(412);
    const missing = await PATCH(
      app,
      "/api/v1/notifications/preferences",
      { timeZone: null },
      withAuth(),
    );
    expect(missing.status).toBe(428);
  });

  it("refuses, on its field, an unknown type, a zone, and bounds", async () => {
    await member();
    const cases: [unknown, string][] = [
      [{ channels: [{ type: "nope", channel: "push", enabled: false }] }, "/channels/0/type"],
      [{ timeZone: "Mars/Olympus" }, "/timeZone"],
      [{ quietFrom: 60 }, "/quietTo"],
      [{ quietFrom: 60, quietTo: 60 }, "/quietTo"],
      [{ quietFrom: 60, quietTo: LIMITS.quietHoursLastMinute + 1 }, "/quietTo"],
      [{}, ""],
    ];
    for (const [body, pointer] of cases) {
      const { status, json } = await PATCH(
        app,
        "/api/v1/notifications/preferences",
        body,
        atRevision(1),
      );
      expect({ body, status }).toEqual({ body, status: 400 });
      expectFail(json, "VALIDATION_ERROR");
      expect(json.issues?.map((issue) => issue.pointer)).toContain(pointer);
    }
  });

  it("says an address the provider stopped, and lifts the stop when the person resumes it", async () => {
    const { person } = await member();
    const read = async () =>
      (await GET<Answer>(app, "/api/v1/notifications/preferences", withAuth())).json.data;
    expect(await read()).toMatchObject({ emailStopped: false });
    await db
      .insert(notificationSettings)
      .values({ userId: person.id, stoppedEmail: person.email.toLowerCase() });
    expect(await read()).toMatchObject({ emailStopped: true });
    const stale = await PATCH(
      app,
      "/api/v1/notifications/preferences",
      { resumeEmail: true },
      atRevision(2),
    );
    expect(stale.status).toBe(412);
    const resumed = await PATCH<Answer>(
      app,
      "/api/v1/notifications/preferences",
      { resumeEmail: true },
      atRevision(1),
    );
    expect(resumed.status).toBe(200);
    expect(resumed.json.data).toMatchObject({ emailStopped: false, revision: 2 });
    expect(await read()).toMatchObject({ emailStopped: false });
  });

  it("reads no stop for an address the person no longer has", async () => {
    const { person } = await member();
    await db
      .insert(notificationSettings)
      .values({ userId: person.id, stoppedEmail: `old-${person.email}` });
    const { json } = await GET<Answer>(app, "/api/v1/notifications/preferences", withAuth());
    expect(json.data).toMatchObject({ emailStopped: false });
  });

  it("refuses an operator acting as the person", async () => {
    const operator = await insertTestUser({ role: "admin" });
    const person = await insertTestUser();
    await setTestUser(person, createTestSession(person.id, { impersonatedBy: operator.id }));
    const { status } = await PATCH(
      app,
      "/api/v1/notifications/preferences",
      { timeZone: null },
      atRevision(1),
    );
    expect(status).toBe(403);
  });
});

describe("deletion", () => {
  it("goes with the person's account and with the organization a row concerns", async () => {
    const { person, org } = await member();
    await probeFor(person, org.id);
    await rawNotification(person.id, { dedupeKey: "own" });
    await db.execute(sql`delete from "organization" where id = ${org.id}`);
    expect(await db.select().from(notifications)).toHaveLength(1);
    await db.execute(sql`delete from "user" where id = ${person.id}`);
    expect(await db.select().from(notifications)).toEqual([]);
  });
});

/**
 * Better Auth's `after` hook runs once the removal committed, so its cleanup
 * may fail. The inbox's join on `member` hides the old rows anyway.
 */
describe("a removed member's inbox", () => {
  beforeEach(() => {
    useRealAuth();
  });

  async function removedGuest() {
    const owner = new RealAuthClient(app);
    await owner.signIn("owner@example.test");
    const created = await owner.call<{ id: string }>("/api/auth/organization/create", {
      name: "Acme",
      slug: "acme",
    });
    await owner.call("/api/auth/organization/invite-member", {
      email: "guest@example.test",
      role: "editor",
    });
    const [pending] = await db.select().from(invitation);
    const guest = new RealAuthClient(app);
    await guest.signIn("guest@example.test");
    await guest.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id });
    const [guestRow] = await db.select().from(user).where(eq(user.email, "guest@example.test"));
    if (!guestRow) throw new Error("the guest signed in");
    await rawNotification(guestRow.id, { organizationId: created.json.id, dedupeKey: "org" });
    const own = await rawNotification(guestRow.id, { dedupeKey: "own" });
    const remove = () =>
      owner.call("/api/auth/organization/remove-member", { memberIdOrEmail: "guest@example.test" });
    return { guestId: guestRow.id, own, remove };
  }

  it("deletes the former organization's rows once the removal committed", async () => {
    const { guestId, own, remove } = await removedGuest();
    expect((await remove()).status).toBe(200);
    expect(await db.select({ id: notifications.id }).from(notifications)).toEqual([{ id: own.id }]);
    expect((await inbox(guestId)).items.map((row) => row.id)).toEqual([own.id]);
  });

  it("hides them when the cleanup fails, the removal standing", async () => {
    const { guestId, own, remove } = await removedGuest();
    // The database refuses the cleanup's delete, for this test alone.
    await db.execute(
      sql`create or replace function refuse_notification_delete() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`,
    );
    await db.execute(
      sql`create trigger refuse_notification_delete before delete on notifications for each row execute function refuse_notification_delete()`,
    );
    try {
      expect((await remove()).status).toBe(200);
      expect(await db.select().from(notifications)).toHaveLength(2);
      expect((await inbox(guestId)).items.map((row) => row.id)).toEqual([own.id]);
      expect(await inboxSummary(guestId, PROBE_REGISTRY)).toEqual({ unread: 1, capped: false });
    } finally {
      await db.execute(sql`drop trigger refuse_notification_delete on notifications`);
      await db.execute(sql`drop function refuse_notification_delete()`);
    }
  });
});

describeIsolation(notificationsIsolation);
