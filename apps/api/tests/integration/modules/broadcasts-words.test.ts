import { beforeEach, describe, expect, it } from "bun:test";
import type { CursorPageResponse } from "@app/types";
import type {
  BroadcastDTO,
  BroadcastPreviewDTO,
  BroadcastTestDTO,
} from "@app/types/modules/broadcasts/dto";
import type { NotificationDTO } from "@app/types/modules/notifications/dto";
import { eq } from "drizzle-orm";
import { broadcasts, notificationPreferences, notifications } from "../../../src/db/schema";
import { migrateJobs } from "../../../src/integrations/pg-boss";
import { deliverNotificationJob } from "../../../src/modules/notifications";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { created, draft, type One, sentNow, signedInAdmin, words } from "../../helpers/broadcasts";
import { countStatements, db, jobsConnection, resetDb } from "../../helpers/db";
import { createTestSession, insertTestOrganization, insertTestUser } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { platformEventsDuring } from "../../helpers/logs";
import { GET, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

sendsJobs([deliverNotificationJob.name]);

beforeEach(async () => {
  await resetDb();
  await migrateJobs(jobsConnection(), [deliverNotificationJob.name]);
  clearTestUser();
});

describe("the test send", () => {
  it("reaches the caller alone, on the broadcast's channels whatever they chose, outside its counts", async () => {
    const admin = await signedInAdmin();
    await insertTestUser();
    await db
      .insert(notificationPreferences)
      .values({ userId: admin.id, type: "broadcast_sent", channel: "in_app", enabled: false });
    const broadcast = await created(draft({ kind: "everyone" }, { channels: ["in_app", "push"] }));
    let answer: Awaited<ReturnType<typeof POST<One<BroadcastTestDTO>>>> | undefined;
    const events = await platformEventsDuring(async () => {
      answer = await POST<One<BroadcastTestDTO>>(
        app,
        `/api/v1/admin/broadcasts/${broadcast.id}/test`,
        {},
        withAuth({ headers: { "Idempotency-Key": '"test-1"' } }),
      );
    });
    expect(answer?.status).toBe(201);
    expect(
      answer?.json.data.deliveries.map(({ channel, status, reason }) => ({
        channel,
        status,
        reason,
      })),
    ).toEqual([
      { channel: "in_app", status: "delivered", reason: null },
      { channel: "push", status: "skipped", reason: "unconfigured" },
    ]);
    expect(events.map((event) => event.event)).toEqual(["platform.broadcast_test_sent"]);
    const rows = await db.select().from(notifications);
    expect(
      rows.map((row) => ({
        userId: row.userId,
        broadcastId: row.broadcastId,
        inInbox: row.inInbox,
      })),
    ).toEqual([{ userId: admin.id, broadcastId: null, inInbox: true }]);
    const read = await GET<One<BroadcastDTO>>(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}`,
      withAuth(),
    );
    expect(read.json.data).toMatchObject({ recipients: 0, counts: [] });
  });
});

describe("its words", () => {
  it("shows each recipient the broadcast's words in their locale, the default's to one whose stored locale is no more", async () => {
    await signedInAdmin();
    // An account made while the product spoke French, its column never rewritten.
    const fr = await insertTestUser({ locale: "fr" });
    const en = await insertTestUser({ locale: "en" });
    const both = await created(draft({ kind: "everyone" }, { link: "/settings" }));
    await sentNow(both);
    await setTestUser(fr, createTestSession(fr.id));
    const former = await GET<CursorPageResponse<NotificationDTO>>(
      app,
      "/api/v1/notifications",
      withAuth(),
    );
    expect(former.json.data[0]).toMatchObject({
      type: "broadcast_sent",
      ...words.en,
      link: "/settings",
    });
    await setTestUser(en, createTestSession(en.id));
    const english = await GET<CursorPageResponse<NotificationDTO>>(
      app,
      "/api/v1/notifications",
      withAuth(),
    );
    expect(english.json.data[0]).toMatchObject({ ...words.en, link: "/settings" });
  });

  it("opens in the organization it was sent to, whichever the person's session holds", async () => {
    await signedInAdmin();
    const member = await insertTestUser({ locale: "en" });
    const told = await insertTestOrganization(member.id, "editor");
    const held = await insertTestOrganization(member.id, "owner");
    const target = { kind: "organization", organizationId: told.id } as const;
    await sentNow(await created(draft(target)));
    await sentNow(await created(draft(target, { link: "/settings/members?tab=sent#top" })));
    await setTestUser(member, createTestSession(member.id, { activeOrganizationId: held.id }));
    const inbox = await GET<CursorPageResponse<NotificationDTO>>(
      app,
      "/api/v1/notifications",
      withAuth(),
    );
    expect(inbox.json.data.map(({ link }) => link)).toEqual([
      `/settings/members?tab=sent&org=${told.id}#top`,
      `/notifications?org=${told.id}`,
    ]);
  });

  it("reads a page of broadcasts' rows in as many statements for one as for five", async () => {
    const admin = await signedInAdmin();
    const person = await insertTestUser({ locale: "en" });
    const send = async () => {
      await setTestUser(admin, createTestSession(admin.id));
      await sentNow(await created(draft({ kind: "person", userId: person.id })));
      await setTestUser(person, createTestSession(person.id));
    };
    await send();
    // The person's day of use is written by their first request: read once before counting.
    await GET(app, "/api/v1/notifications", withAuth());
    const one = await countStatements(() => GET(app, "/api/v1/notifications", withAuth()));
    for (let i = 0; i < 4; i += 1) await send();
    const five = await countStatements(() => GET(app, "/api/v1/notifications", withAuth()));
    expect(five).toBe(one);
  });

  it("shows the type's own words for a row whose broadcast is gone", async () => {
    await signedInAdmin();
    const person = await insertTestUser({ locale: "en" });
    const broadcast = await created(draft({ kind: "person", userId: person.id }));
    await sentNow(broadcast);
    await db.delete(broadcasts).where(eq(broadcasts.id, broadcast.id));
    await setTestUser(person, createTestSession(person.id));
    const inbox = await GET<CursorPageResponse<NotificationDTO>>(
      app,
      "/api/v1/notifications",
      withAuth(),
    );
    expect(inbox.json.data[0]).toMatchObject({ title: "An announcement", link: "/notifications" });
  });

  it("previews each channel, the email by its template, a body's markup escaped and no unsubscribe link", async () => {
    await signedInAdmin();
    const broadcast = await created(
      draft(
        { kind: "everyone" },
        {
          copy: { en: { title: "Hi", body: "<script>alert(1)</script>" } },
        },
      ),
    );
    const { status, json } = await GET<One<BroadcastPreviewDTO>>(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}/preview`,
      withAuth({ query: { locale: "en" } }),
    );
    expect(status).toBe(200);
    expect(json.data).toMatchObject({
      locale: "en",
      push: { title: "Hi", body: "<script>alert(1)</script>" },
      inbox: { title: "Hi", link: "/notifications" },
      email: { subject: "Hi" },
    });
    expect(json.data.email.html).not.toContain("<script>alert(1)</script>");
    expect(json.data.email.html).toContain("&lt;script&gt;");
    expect(json.data.email.html).not.toContain("unsubscribe?token");
  });
});
