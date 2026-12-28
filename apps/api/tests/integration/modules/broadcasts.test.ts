import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { type CursorPageResponse, DEFAULT_LOCALE, LIMITS } from "@app/types";
import type { BroadcastAudienceDTO, BroadcastDTO } from "@app/types/modules/broadcasts/dto";
import { targetSchema } from "@app/types/modules/broadcasts/inputs";
import type { NotificationDTO } from "@app/types/modules/notifications/dto";
import { and, eq, sql } from "drizzle-orm";
import {
  broadcasts,
  devices,
  notificationDeliveries,
  notificationPreferences,
  notifications,
  organization,
} from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { migrateJobs } from "../../../src/integrations/pg-boss";
import { type BroadcastSegment, broadcastSegmentsHook } from "../../../src/modules/broadcasts";
import { broadcastsMaintenance } from "../../../src/modules/broadcasts/maintenance";
import {
  audienceOf,
  createBroadcast,
  fanOutBatch,
  freezeTotalsBeforePurge,
  runDueBroadcasts,
} from "../../../src/modules/broadcasts/service";
import { deliverNotificationJob } from "../../../src/modules/notifications";
import { notificationsMaintenance } from "../../../src/modules/notifications/maintenance";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import {
  at,
  BATCH_OWN_STATEMENTS,
  broadcastRow,
  created,
  device,
  draft,
  type One,
  PER_RECIPIENT_STATEMENTS,
  pushSender,
  recipientsOf,
  rowsOf,
  sentNow,
  signedInAdmin,
  words,
} from "../../helpers/broadcasts";
import { countStatements, db, jobsConnection, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestOrganization,
  insertTestUser,
  removeMembership,
} from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { sendsJobs } from "../../helpers/jobs";
import { platformEventsDuring } from "../../helpers/logs";
import { GET, PATCH, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";
import { broadcastsIsolation } from "./broadcasts.isolation";

/** Who may call each route is the access matrix's. The races are `broadcasts.concurrency.ts`'s. */

const app = createTestApp();

sendsJobs([deliverNotificationJob.name]);

beforeEach(async () => {
  await resetDb();
  await migrateJobs(jobsConnection(), [deliverNotificationJob.name]);
  clearTestUser();
});
afterEach(() => broadcastSegmentsHook.set([]));

describe("a draft", () => {
  it("is written with its words, its channels and its target, and recorded", async () => {
    const admin = await signedInAdmin();
    let answer: Awaited<ReturnType<typeof POST<One<BroadcastDTO>>>> | undefined;
    const events = await platformEventsDuring(async () => {
      answer = await POST<One<BroadcastDTO>>(app, "/api/v1/admin/broadcasts", draft(), withAuth());
    });
    if (!answer) throw new Error("answered");
    expect(answer.status).toBe(201);
    expectSuccess(answer.json);
    expect(answer.raw.headers.get("location")).toBe(
      `/api/v1/admin/broadcasts/${answer.json.data.id}`,
    );
    expect(answer.json.data).toMatchObject({
      status: "draft",
      copy: words,
      link: null,
      channels: ["in_app", "push", "email"],
      target: { kind: "everyone", platforms: [], locales: [] },
      created: { userId: admin.id, label: admin.name },
      scheduled: null,
      cancelled: null,
      recipients: 0,
      counts: [],
      revision: 1,
    });
    expect(events).toEqual([
      expect.objectContaining({
        event: "platform.broadcast_created",
        actorId: admin.id,
        targetId: answer.json.data.id,
      }),
    ]);
  });

  it("logs nothing for a write rolled back", async () => {
    const admin = await signedInAdmin();
    const events = await platformEventsDuring(() =>
      withTransaction(async () => {
        await createBroadcast(
          { userId: admin.id },
          {
            copy: words,
            link: null,
            channels: ["in_app"],
            target: targetSchema.parse({ kind: "everyone" }),
          },
        );
        throw new Error("rolled back");
      }).catch(() => undefined),
    );
    expect(events).toEqual([]);
    expect(await db.select().from(broadcasts)).toEqual([]);
  });

  it("refuses, on its field, a target naming nothing that exists, a link off the product, a platform of none", async () => {
    await signedInAdmin();
    const cases: [unknown, string][] = [
      [
        draft({ kind: "organization", organizationId: "00000000-0000-4000-8000-000000000001" }),
        "/target/organizationId",
      ],
      [draft({ kind: "person", userId: "00000000-0000-4000-8000-000000000001" }), "/target/userId"],
      [draft({ kind: "segment", segment: "nope" }), "/target/segment"],
      [draft({ kind: "organization" }), "/target/organizationId"],
      [draft({ kind: "everyone", platforms: ["symbian"] }), "/target/platforms/0"],
      [draft({ kind: "everyone" }, { link: "//evil.example" }), "/link"],
      [draft({ kind: "everyone" }, { link: "https://evil.example/x" }), "/link"],
      // The default locale's words are required: a draft without them is refused on them.
      [draft({ kind: "everyone" }, { copy: {} }), `/copy/${DEFAULT_LOCALE}`],
      [draft({ kind: "everyone" }, { channels: [] }), "/channels"],
    ];
    for (const [body, pointer] of cases) {
      const { status, json } = await POST(app, "/api/v1/admin/broadcasts", body, withAuth());
      expect({ pointer, status }).toEqual({ pointer, status: 400 });
      expectFail(json, "VALIDATION_ERROR");
      expect(json.issues?.map((issue) => issue.pointer)).toContain(pointer);
    }
  });

  it("is changed against its revision: a PATCH naming an old revision is 412, one naming none 428", async () => {
    await signedInAdmin();
    const broadcast = await created();
    const changed = await PATCH<One<BroadcastDTO>>(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}`,
      { link: "/settings" },
      at(1),
    );
    expect(changed.status).toBe(200);
    expect(changed.json.data).toMatchObject({ link: "/settings", revision: 2 });
    const stale = await PATCH(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}`,
      { link: null },
      at(1),
    );
    expect(stale.status).toBe(412);
    expectFail(stale.json, "REVISION_CHANGED");
    const unnamed = await PATCH(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}`,
      { link: null },
      withAuth(),
    );
    expect(unnamed.status).toBe(428);
  });

  it("answers 404 a broadcast that does not exist", async () => {
    await signedInAdmin();
    const { status, json } = await GET(
      app,
      "/api/v1/admin/broadcasts/00000000-0000-4000-8000-000000000001",
      withAuth(),
    );
    expect(status).toBe(404);
    expectFail(json, "BROADCAST_NOT_FOUND");
  });
});

describe("the history", () => {
  it("pages newest first, in as many statements for one row as for five", async () => {
    await signedInAdmin();
    await created();
    const one = await countStatements(() =>
      GET(app, "/api/v1/admin/broadcasts", withAuth({ query: { limit: "2" } })),
    );
    for (let i = 0; i < 4; i += 1) await created();
    const five = await countStatements(() =>
      GET(app, "/api/v1/admin/broadcasts", withAuth({ query: { limit: "2" } })),
    );
    expect(five).toBe(one);
    const first = await GET<CursorPageResponse<{ id: string }>>(
      app,
      "/api/v1/admin/broadcasts",
      withAuth({ query: { limit: "3" } }),
    );
    expect(first.json.data).toHaveLength(3);
    const cursor = first.json.page.nextCursor;
    if (!cursor) throw new Error("a second page");
    const second = await GET<CursorPageResponse<{ id: string }>>(
      app,
      "/api/v1/admin/broadcasts",
      withAuth({ query: { limit: "3", cursor } }),
    );
    expect(second.json.data).toHaveLength(2);
  });
});

describe("whom it reaches", () => {
  it("everyone: every account but a guest and the banned, once, and a locale's filter, a stored locale that is no more read as the default", async () => {
    const admin = await signedInAdmin();
    const fr = await insertTestUser({ locale: "fr" });
    const en = await insertTestUser({ locale: "en" });
    await insertTestUser({ isAnonymous: true });
    await insertTestUser({ banned: true });
    const lapsed = await insertTestUser({ banned: true, banExpires: new Date(Date.now() - 1000) });
    const all = await created();
    await sentNow(all, 2);
    expect(await recipientsOf(all.id)).toEqual([admin.id, fr.id, en.id, lapsed.id].sort());
    expect((await broadcastRow(all.id))?.status).toBe("sent");
    const english = await created(draft({ kind: "everyone", locales: ["en"] }));
    await sentNow(english, 2);
    expect(await recipientsOf(english.id)).toEqual([admin.id, fr.id, en.id, lapsed.id].sort());
    // Kept from the time of two languages: its words and its target name French, and it still reads.
    await db
      .update(broadcasts)
      .set({
        copy: sql`${JSON.stringify({ fr: { title: "Avant", body: "Avant." }, ...words })}::jsonb`,
        targetLocales: ["fr"],
      })
      .where(eq(broadcasts.id, english.id));
    const kept = await GET<One<BroadcastDTO>>(
      app,
      `/api/v1/admin/broadcasts/${english.id}`,
      withAuth(),
    );
    expect(kept.status).toBe(200);
    expect(kept.json.data).toMatchObject({ copy: words, target: { locales: ["en"] } });
  });

  it("an organization's members, its rows hidden once one leaves", async () => {
    const admin = await signedInAdmin();
    const owner = await insertTestUser({ locale: "en" });
    const org = await insertTestOrganization(owner.id);
    const leaver = await insertTestUser();
    await addTestMember(org.id, leaver.id);
    await insertTestUser();
    const broadcast = await created(draft({ kind: "organization", organizationId: org.id }));
    await sentNow(broadcast);
    expect(await recipientsOf(broadcast.id)).toEqual([owner.id, leaver.id].sort());
    expect((await rowsOf(broadcast.id)).every((row) => row.organizationId === org.id)).toBe(true);
    await removeMembership(leaver.id, org.id);
    await setTestUser(leaver, createTestSession(leaver.id));
    const inbox = await GET<CursorPageResponse<NotificationDTO>>(
      app,
      "/api/v1/notifications",
      withAuth(),
    );
    expect(inbox.json.data).toEqual([]);
    void admin;
  });

  it("an organization being deleted reaches nobody, and the broadcast ends sent", async () => {
    await signedInAdmin();
    const owner = await insertTestUser();
    const org = await insertTestOrganization(owner.id);
    const broadcast = await created(draft({ kind: "organization", organizationId: org.id }));
    await db.update(organization).set({ deletedAt: new Date() }).where(eq(organization.id, org.id));
    await sentNow(broadcast);
    expect(await recipientsOf(broadcast.id)).toEqual([]);
    expect((await broadcastRow(broadcast.id))?.status).toBe("sent");
    const audience = await GET<One<BroadcastAudienceDTO>>(
      app,
      "/api/v1/admin/broadcast-audience",
      withAuth({ query: { kind: "organization", organizationId: org.id } }),
    );
    expect(audience.status).toBe(400);
  });

  it("an account's deletion clears a draft's person, and the draft stays", async () => {
    await signedInAdmin();
    const person = await insertTestUser();
    const owner = await insertTestUser();
    const org = await insertTestOrganization(owner.id);
    const toPerson = await created(draft({ kind: "person", userId: person.id }));
    const toOrg = await created(draft({ kind: "organization", organizationId: org.id }));
    await db.execute(sql`delete from "user" where id = ${person.id}`);
    await db.execute(sql`delete from "organization" where id = ${org.id}`);
    expect(await broadcastRow(toPerson.id)).toMatchObject({ status: "draft", targetUserId: null });
    expect(await broadcastRow(toOrg.id)).toMatchObject({
      status: "draft",
      targetOrganizationId: null,
    });
  });

  it("a person: them alone", async () => {
    await signedInAdmin();
    const person = await insertTestUser();
    await insertTestUser();
    const broadcast = await created(draft({ kind: "person", userId: person.id }));
    await sentNow(broadcast);
    expect(await recipientsOf(broadcast.id)).toEqual([person.id]);
  });

  it("a segment: its members joined to the accounts, each once however the hook orders a batch", async () => {
    await signedInAdmin();
    const people = await Promise.all([1, 2, 3, 4].map(() => insertTestUser()));
    const banned = await insertTestUser({ banned: true });
    const ids = [
      ...people.map((one) => one.id),
      banned.id,
      "00000000-0000-4000-8000-00000000dead",
    ].sort();
    const calls: (string | null)[] = [];
    const segment: BroadcastSegment = {
      id: "early",
      label: { en: "Early" },
      // Each batch answered reversed and with a repeat: the fan-out orders it.
      members: async (after, limit) => {
        calls.push(after);
        const page = ids.filter((id) => after === null || id > after).slice(0, limit);
        return [...page].reverse().concat(page.slice(0, 1));
      },
    };
    broadcastSegmentsHook.set([segment]);
    const segments = await GET<One<{ id: string; label: string }[]>>(
      app,
      "/api/v1/admin/broadcast-segments",
      withAuth(),
    );
    expect(segments.json.data).toEqual([{ id: "early", label: "Early" }]);
    const broadcast = await created(draft({ kind: "segment", segment: "early" }));
    await sentNow(broadcast, 2);
    expect(await recipientsOf(broadcast.id)).toEqual(people.map((one) => one.id).sort());
    // The count read it once, then the fan-out asked after each batch's last id, never back.
    expect(calls).toEqual([null, null, ...ids.filter((_, index) => index % 2 === 1)]);
  });

  it("a segment the product removed cancels the broadcast at its fan-out", async () => {
    await signedInAdmin();
    broadcastSegmentsHook.set([{ id: "gone", label: { en: "Gone" }, members: async () => [] }]);
    const broadcast = await created(draft({ kind: "segment", segment: "gone" }));
    broadcastSegmentsHook.set([]);
    await sentNow(broadcast);
    expect(await broadcastRow(broadcast.id)).toMatchObject({
      status: "cancelled",
      cancelReason: "segment_gone",
    });
  });

  it("a platform filter: the people with a device of it, their push to that device alone", async () => {
    await signedInAdmin();
    const both = await insertTestUser();
    const android = await insertTestUser();
    await insertTestUser();
    await db
      .insert(devices)
      .values([device(both, "ios"), device(both, "android"), device(android, "android")]);
    const audience = await GET<One<BroadcastAudienceDTO>>(
      app,
      "/api/v1/admin/broadcast-audience",
      withAuth({ query: { kind: "everyone", platforms: "ios" } }),
    );
    expect(audience.json.data).toMatchObject({
      total: 1,
      byPlatform: [
        { platform: "ios", count: 1 },
        { platform: "android", count: 1 },
      ],
    });
    const broadcast = await created(
      draft({ kind: "everyone", platforms: ["ios"] }, { channels: ["push"] }),
    );
    await POST(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}/schedule`,
      { confirmedAudience: 1 },
      at(broadcast.revision),
    );
    await runDueBroadcasts({ now: new Date(Date.now() + 1000), senders: { push: pushSender() } });
    expect(await recipientsOf(broadcast.id)).toEqual([both.id]);
    const pushes = await db
      .select({ platform: notificationDeliveries.platform, status: notificationDeliveries.status })
      .from(notificationDeliveries);
    expect(pushes).toEqual([{ platform: "ios", status: "pending" }]);
    const read = await GET<One<BroadcastDTO>>(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}`,
      withAuth(),
    );
    expect(read.json.data.counts).toEqual([
      { channel: "push", platform: "ios", status: "pending", reason: null, count: 1 },
    ]);
  });

  it("counts the audience by locale, and walks a segment to its cap", async () => {
    await signedInAdmin();
    // Counted as the default's, whose words it is sent.
    await insertTestUser({ locale: "fr" });
    await insertTestUser({ locale: "en" });
    const audience = await GET<One<BroadcastAudienceDTO>>(
      app,
      "/api/v1/admin/broadcast-audience",
      withAuth({ query: { kind: "everyone" } }),
    );
    expect(audience.json.data).toEqual({
      total: 3,
      capped: false,
      byLocale: [{ locale: "en", count: 3 }],
      byPlatform: [],
      needsConfirmation: true,
    });
    const members = (await db.select({ id: sql<string>`id` }).from(sql`"user"`))
      .map((row) => row.id)
      .sort();
    broadcastSegmentsHook.set([
      {
        id: "all",
        label: { en: "All" },
        members: async (after, limit) =>
          members.filter((id) => after === null || id > after).slice(0, limit),
      },
    ]);
    const capped = await audienceOf(targetSchema.parse({ kind: "segment", segment: "all" }), 2);
    expect(capped).toMatchObject({ total: 2, capped: true, needsConfirmation: true });
  });
});

describe("sending", () => {
  it("asks for the count the admin confirmed before sending to everyone", async () => {
    await signedInAdmin();
    const broadcast = await created();
    const refused = await POST(app, `/api/v1/admin/broadcasts/${broadcast.id}/schedule`, {}, at(1));
    expect(refused.status).toBe(409);
    expectFail(refused.json, "BROADCAST_UNCONFIRMED");
    // A count confirmed before the audience was read, or below it, confirms nothing.
    const below = await POST(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}/schedule`,
      { confirmedAudience: 0 },
      at(1),
    );
    expect(below.status).toBe(409);
    expectFail(below.json, "BROADCAST_UNCONFIRMED");
    const person = await insertTestUser();
    const one = await created(draft({ kind: "person", userId: person.id }));
    const later = new Date(Date.now() + 3_600_000).toISOString();
    const scheduled = await POST<One<BroadcastDTO>>(
      app,
      `/api/v1/admin/broadcasts/${one.id}/schedule`,
      { at: later },
      at(1),
    );
    expect(scheduled.status).toBe(200);
    expect(scheduled.json.data).toMatchObject({ status: "scheduled", sendAt: later });
    // Not due yet: the schedule leaves it.
    await runDueBroadcasts();
    expect(await rowsOf(one.id)).toEqual([]);
  });

  it("gives each due broadcast a batch a pass, so a large one never holds the others", async () => {
    await signedInAdmin();
    await Promise.all([1, 2, 3].map(() => insertTestUser()));
    const first = await created();
    const second = await created();
    for (const one of [first, second])
      await POST(
        app,
        `/api/v1/admin/broadcasts/${one.id}/schedule`,
        { confirmedAudience: 4 },
        at(1),
      );
    await runDueBroadcasts({ now: new Date(Date.now() + 1000), batch: 1, budgetMs: 0 });
    expect(await rowsOf(first.id)).toHaveLength(1);
    expect(await rowsOf(second.id)).toHaveLength(1);
  });

  it("bounds a batch's statements: a few of its own, and as many a recipient as one notification's plan", async () => {
    await signedInAdmin();
    const statementsFor = async (people: number) => {
      await Promise.all(Array.from({ length: people }, () => insertTestUser()));
      const broadcast = await created();
      await db
        .update(broadcasts)
        .set({ status: "sending", sendAt: new Date() })
        .where(eq(broadcasts.id, broadcast.id));
      const counted = await countStatements(() => fanOutBatch(broadcast.id, new Date(), 100));
      await db.delete(notifications);
      return counted;
    };
    // The admin alone, then the admin and five more.
    const one = await statementsFor(0);
    const six = await statementsFor(5);
    expect(one).toBeLessThanOrEqual(BATCH_OWN_STATEMENTS + PER_RECIPIENT_STATEMENTS);
    expect(six).toBeLessThanOrEqual(BATCH_OWN_STATEMENTS + 6 * PER_RECIPIENT_STATEMENTS);
  });

  it("stopped after a batch and run again writes each person once", async () => {
    await signedInAdmin();
    await Promise.all([1, 2, 3].map(() => insertTestUser()));
    const broadcast = await created();
    await POST(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}/schedule`,
      { confirmedAudience: 4 },
      at(1),
    );
    const now = new Date(Date.now() + 1000);
    await runDueBroadcasts({ now, batch: 1, budgetMs: 0 });
    expect(await rowsOf(broadcast.id)).toHaveLength(1);
    // The worker died after its batch: the cursor written back, the batch run again.
    await db.update(broadcasts).set({ fanoutCursor: null }).where(eq(broadcasts.id, broadcast.id));
    await runDueBroadcasts({ now, batch: 1 });
    expect(await rowsOf(broadcast.id)).toHaveLength(4);
    expect((await broadcastRow(broadcast.id))?.status).toBe("sent");
    // Late and run again: never twice.
    await runDueBroadcasts({ now: new Date(Date.now() + 3_600_000) });
    expect(await rowsOf(broadcast.id)).toHaveLength(4);
  });

  it("a cancel mid-fan-out stops it and skips what waits; what was sent stays sent", async () => {
    await signedInAdmin();
    await Promise.all([1, 2, 3].map(() => insertTestUser()));
    const broadcast = await created(draft({ kind: "everyone" }, { channels: ["in_app", "email"] }));
    await POST(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}/schedule`,
      { confirmedAudience: 4 },
      at(1),
    );
    const now = new Date(Date.now() + 1000);
    await runDueBroadcasts({ now, batch: 1, budgetMs: 0 });
    const read = await GET<One<BroadcastDTO>>(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}`,
      withAuth(),
    );
    expect(read.json.data.status).toBe("sending");
    // An email waiting for its send, as an email channel configured leaves it.
    const [row] = await rowsOf(broadcast.id);
    if (!row) throw new Error("a first batch");
    await db
      .update(notificationDeliveries)
      .set({ status: "pending", reason: null })
      .where(
        and(
          eq(notificationDeliveries.notificationId, row.id),
          eq(notificationDeliveries.channel, "email"),
        ),
      );
    let events: Record<string, unknown>[] = [];
    let cancelled: Awaited<ReturnType<typeof POST<One<BroadcastDTO>>>> | undefined;
    events = await platformEventsDuring(async () => {
      cancelled = await POST<One<BroadcastDTO>>(
        app,
        `/api/v1/admin/broadcasts/${broadcast.id}/cancel`,
        {},
        at(read.json.data.revision),
      );
    });
    expect(cancelled?.json.data).toMatchObject({
      status: "cancelled",
      cancelled: { reason: "admin" },
    });
    expect(events.map((event) => event.event)).toEqual(["platform.broadcast_cancelled"]);
    await runDueBroadcasts({ now });
    expect(await rowsOf(broadcast.id)).toHaveLength(1);
    const deliveries = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationId, row.id));
    expect(deliveries.filter((one) => one.channel === "email")).toEqual([
      expect.objectContaining({ status: "skipped", reason: "cancelled" }),
    ]);
    expect(deliveries.filter((one) => one.channel === "in_app")).toEqual([
      expect.objectContaining({ status: "delivered" }),
    ]);
    const again = await PATCH(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}`,
      { link: null },
      at(cancelled?.json.data.revision ?? 0),
    );
    expect(again.status).toBe(409);
    expectFail(again.json, "BROADCAST_LOCKED");
  });

  it("a cancel once its fan-out ended skips what still waits behind the drain, and is refused once nothing does", async () => {
    await signedInAdmin();
    const people = [await insertTestUser(), await insertTestUser(), await insertTestUser()];
    const broadcast = await created(draft({ kind: "everyone" }, { channels: ["in_app", "email"] }));
    await sentNow(broadcast);
    const emailOf = (userId: string) =>
      db
        .select({ status: notificationDeliveries.status, reason: notificationDeliveries.reason })
        .from(notificationDeliveries)
        .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
        .where(
          and(
            eq(notifications.broadcastId, broadcast.id),
            eq(notifications.userId, userId),
            eq(notificationDeliveries.channel, "email"),
          ),
        );
    /** A person's email left as an email channel configured leaves it: waiting, or leased by a drain. */
    const waiting = async (userId: string, lease: "none" | "running") => {
      const [row] = (await rowsOf(broadcast.id)).filter((one) => one.userId === userId);
      await db
        .update(notificationDeliveries)
        .set({
          status: "pending",
          reason: null,
          leaseUntil: lease === "running" ? sql`now() + interval '5 minutes'` : null,
        })
        .where(
          and(
            eq(notificationDeliveries.notificationId, row?.id ?? ""),
            eq(notificationDeliveries.channel, "email"),
          ),
        );
    };
    const [first, second] = people;
    if (!first || !second) throw new Error("three people");
    const read = () =>
      GET<One<BroadcastDTO>>(app, `/api/v1/admin/broadcasts/${broadcast.id}`, withAuth());
    const cancel = (revision: number) =>
      POST<One<BroadcastDTO>>(
        app,
        `/api/v1/admin/broadcasts/${broadcast.id}/cancel`,
        {},
        at(revision),
      );
    const sent = (await read()).json.data;
    expect(sent).toMatchObject({ status: "sent" });

    // Nothing waits: locked, as before.
    const none = await cancel(sent.revision);
    expect(none.status).toBe(409);
    expectFail(none.json, "BROADCAST_LOCKED");

    // One being sent alone: nothing a cancel could still stop.
    await waiting(second.id, "running");
    const leased = await cancel(sent.revision);
    expect(leased.status).toBe(409);
    expectFail(leased.json, "BROADCAST_LOCKED");
    expect((await read()).json.data.status).toBe("sent");

    await waiting(first.id, "none");
    let cancelled: Awaited<ReturnType<typeof cancel>> | undefined;
    const events = await platformEventsDuring(async () => {
      cancelled = await cancel(sent.revision);
    });
    expect(cancelled?.status).toBe(200);
    expect(cancelled?.json.data).toMatchObject({
      status: "cancelled",
      sentAt: sent.sentAt,
      cancelled: { reason: "admin" },
    });
    expect(sent.sentAt).not.toBeNull();
    expect(events.map((event) => event.event)).toEqual(["platform.broadcast_cancelled"]);
    expect(await emailOf(first.id)).toEqual([{ status: "skipped", reason: "cancelled" }]);
    // The leased one ends as its send ends, marked so that no later run sends it.
    expect(await emailOf(second.id)).toEqual([{ status: "pending", reason: "cancelled" }]);
  });

  it("a person's choice holds: announcements' in-app turned off keeps the row out of their inbox", async () => {
    await signedInAdmin();
    const person = await insertTestUser();
    await db
      .insert(notificationPreferences)
      .values({ userId: person.id, type: "broadcast_sent", channel: "in_app", enabled: false });
    const broadcast = await created(draft({ kind: "person", userId: person.id }));
    await sentNow(broadcast);
    expect((await rowsOf(broadcast.id))[0]?.inInbox).toBe(false);
  });

  it("counts by channel, status and reason: a channel unconfigured says so", async () => {
    await signedInAdmin();
    const person = await insertTestUser();
    const broadcast = await created(
      draft({ kind: "person", userId: person.id }, { channels: ["in_app", "push"] }),
    );
    await sentNow(broadcast);
    const read = await GET<One<BroadcastDTO>>(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}`,
      withAuth(),
    );
    expect(read.json.data.recipients).toBe(1);
    expect([...read.json.data.counts].sort((a, b) => a.channel.localeCompare(b.channel))).toEqual([
      { channel: "in_app", platform: null, status: "delivered", reason: null, count: 1 },
      { channel: "push", platform: null, status: "skipped", reason: "unconfigured", count: 1 },
    ]);
  });

  it("freezes a day before the purge: rows 89 days and 23 hours old are counted into totals, still kept", async () => {
    await signedInAdmin();
    const person = await insertTestUser();
    const broadcast = await created(
      draft({ kind: "person", userId: person.id }, { channels: ["in_app"] }),
    );
    await sentNow(broadcast);
    await db.execute(
      sql`update notifications set created_at = now() - interval '89 days 23 hours' where broadcast_id = ${broadcast.id}`,
    );
    for (const task of broadcastsMaintenance()) await task.run();
    expect((await broadcastRow(broadcast.id))?.totals).toMatchObject({ recipients: 1 });
    expect(await rowsOf(broadcast.id)).toHaveLength(1);
  });

  it("freezes its counts before the notifications' purge takes its rows", async () => {
    await signedInAdmin();
    const person = await insertTestUser();
    const broadcast = await created(
      draft({ kind: "person", userId: person.id }, { channels: ["in_app"] }),
    );
    await sentNow(broadcast);
    await db.execute(
      sql`update notifications set created_at = now() - interval '91 days' where broadcast_id = ${broadcast.id}`,
    );
    expect(await freezeTotalsBeforePurge({ days: LIMITS.notificationRetentionDays })).toBe(1);
    for (const task of notificationsMaintenance()) await task.run();
    expect(await rowsOf(broadcast.id)).toEqual([]);
    const read = await GET<One<BroadcastDTO>>(
      app,
      `/api/v1/admin/broadcasts/${broadcast.id}`,
      withAuth(),
    );
    expect(read.json.data).toMatchObject({
      recipients: 1,
      counts: [{ channel: "in_app", status: "delivered", count: 1 }],
    });
  });

  it("fans out nothing for a draft", async () => {
    await signedInAdmin();
    const broadcast = await created();
    expect(await fanOutBatch(broadcast.id, new Date())).toBe(false);
    expect(await rowsOf(broadcast.id)).toEqual([]);
  });
});

describeIsolation(broadcastsIsolation);
