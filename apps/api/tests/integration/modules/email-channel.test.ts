import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { peerPerTest } from "@app/testing/peer";
import { SECOND } from "@app/utils/time";
import { and, eq, sql } from "drizzle-orm";
import { signStandardWebhook } from "../../../src/common/signatures";
import {
  notificationDeliveries,
  notificationEmailEvents,
  notificationPreferences,
  notificationSettings,
  user,
} from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { migrateJobs } from "../../../src/integrations/pg-boss";
import { createResendSender } from "../../../src/integrations/resend/client";
import * as resendWebhook from "../../../src/integrations/resend/webhook";
import { RESEND_CLOCK_SKEW_SECONDS } from "../../../src/integrations/resend/webhook";
import { deliverNotificationJob, notify } from "../../../src/modules/notifications";
import {
  DELIVERY_LEASE_SECONDS,
  planDeliveries,
} from "../../../src/modules/notifications/delivery";
import { emailChannelSender } from "../../../src/modules/notifications/email-channel";
import {
  markOpened,
  receiveResendCallback,
  unsubscribe,
} from "../../../src/modules/notifications/service";
import { unsubscribeToken } from "../../../src/modules/notifications/unsubscribe";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import { insertTestUser, type TestUser, testAddress } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import {
  drainAll,
  EMAIL_REGISTRY,
  NOTICE_TYPE,
  noticeParams,
  PROBE_TYPE,
  probeParams,
} from "../../helpers/notifications";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();
const provider = peerPerTest();
const SECRET = process.env.NOTIFICATIONS_UNSUBSCRIBE_SECRET ?? "";
const WEBHOOK_SECRET = process.env.RESEND_WEBHOOK_SECRET ?? "";

interface Posted {
  path: string;
  idempotencyKey: string | null;
  body: Record<string, unknown>;
}

/** Resend's fake: answers each message an id, and records what it was sent. */
async function resend(): Promise<{ posted: Posted[]; origin: string }> {
  const posted: Posted[] = [];
  const origin = await provider(async (request) => {
    const body = (await request.json()) as Record<string, unknown>;
    posted.push({
      path: new URL(request.url).pathname,
      idempotencyKey: request.headers.get("idempotency-key"),
      body,
    });
    return Response.json({ id: `email_${posted.length}` });
  });
  return { posted, origin };
}

const senderAt = (origin: string) =>
  emailChannelSender({
    send: createResendSender({
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 2_000,
      baseUrl: origin,
    }),
    secret: SECRET,
    origin: "https://app.example.test",
    budget: { perSecond: 50, authPerSecond: 1 },
  });

async function notified(person: TestUser, type = PROBE_TYPE): Promise<string> {
  const params = type === NOTICE_TYPE ? noticeParams() : probeParams();
  const [id] = await withTransaction((tx) =>
    notify(type, { to: person.id, params }, tx, EMAIL_REGISTRY),
  );
  if (!id) throw new Error("notify() wrote a row");
  return id;
}

/** The person turns the probe's email on, so it has an email to send. */
const withEmail = (person: TestUser) =>
  db
    .insert(notificationPreferences)
    .values({ userId: person.id, type: PROBE_TYPE, channel: "email", enabled: true });

const emailRow = async (notificationId: string) =>
  (
    await db
      .select()
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.notificationId, notificationId),
          eq(notificationDeliveries.channel, "email"),
        ),
      )
  )[0];

const emailChoice = async (person: TestUser, type: string) =>
  (
    await db
      .select({ enabled: notificationPreferences.enabled })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, person.id),
          eq(notificationPreferences.type, type),
          eq(notificationPreferences.channel, "email"),
        ),
      )
  )[0]?.enabled;

/** Whether the person gets the type's email: their choice, else its default. */
const emailOn = async (person: TestUser, type: string) =>
  (await emailChoice(person, type)) ?? EMAIL_REGISTRY[type]?.channels.email === "on";

const revisionOf = async (person: TestUser) =>
  (
    await db
      .select({ revision: notificationSettings.revision })
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, person.id))
  )[0]?.revision;

sendsJobs([deliverNotificationJob.name]);

beforeEach(async () => {
  await resetDb();
  await migrateJobs(jobsConnection(), [deliverNotificationJob.name]);
  clearTestUser();
});

describe("a notification's email", () => {
  it("carries the List-Unsubscribe pair on a type the person may turn off, never on a mandatory one", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const optional = await notified(person);
    const notice = await notified(person, NOTICE_TYPE);
    const { posted, origin } = await resend();
    const email = senderAt(origin);
    const now = new Date();
    await planDeliveries(optional, now, { email }, EMAIL_REGISTRY);
    await planDeliveries(notice, now, { email }, EMAIL_REGISTRY);
    await drainAll({ senders: { email }, registry: EMAIL_REGISTRY });

    expect(posted).toHaveLength(2);
    const byTitle = (title: string) => posted.find((post) => post.body.subject === title);
    const probe = byTitle("Probe happened (fr)");
    const token = unsubscribeToken(person.id, PROBE_TYPE, SECRET);
    expect(probe?.body.headers).toEqual({
      "List-Unsubscribe": `<https://app.example.test/api/v1/public/notifications/unsubscribe?token=${encodeURIComponent(token)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(String(probe?.body.html)).toContain(
      `https://app.example.test/fr/notifications/unsubscribe?token=${encodeURIComponent(token)}`,
    );
    expect(byTitle("Notice (fr)")?.body.headers).toBeUndefined();
    // Each send under its delivery's id, Resend's id kept.
    const row = await emailRow(optional);
    expect(probe?.idempotencyKey).toBe(row?.id ?? "");
    expect(row).toMatchObject({ status: "sent" });
    expect(row?.providerRef).toMatch(/^email_/);
  });

  it("is skipped unconfigured, never failed, while Resend has no key", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const id = await notified(person);
    // The deployment's own senders: the tests set no RESEND_API_KEY.
    await planDeliveries(id, new Date(), undefined, EMAIL_REGISTRY);
    expect(await emailRow(id)).toMatchObject({ status: "skipped", reason: "unconfigured" });
  });
});

describe("the one-click unsubscribe", () => {
  it("turns the one type's email off, raising the revision of the person's choices", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    await db.insert(notificationSettings).values({ userId: person.id });
    await unsubscribe(
      testAddress("203.0.113.1"),
      unsubscribeToken(person.id, PROBE_TYPE, SECRET),
      EMAIL_REGISTRY,
    );
    expect(await emailOn(person, PROBE_TYPE)).toBe(false);
    expect(await emailOn(person, NOTICE_TYPE)).toBe(true);
    expect(await revisionOf(person)).toBe(2);
  });

  it("refuses a token altered, or made for another type", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const token = unsubscribeToken(person.id, PROBE_TYPE, SECRET);
    const refusal = (value: string) =>
      unsubscribe(testAddress("203.0.113.2"), value, EMAIL_REGISTRY).then(
        () => "turned off",
        (error: { code?: string }) => error.code,
      );
    // The second-to-last character: the last one holds padding bits, so
    // changing it left the token valid one run in 64.
    const second = token.at(-2) === "A" ? "B" : "A";
    const flipped = `${token.slice(0, -2)}${second}${token.slice(-1)}`;
    expect(flipped).not.toBe(token);
    const signature = token.split(".")[2] ?? "";
    expect(await refusal(flipped)).toBe("UNAUTHORIZED");
    expect(await refusal(`${person.id}.${NOTICE_TYPE}.${signature}`)).toBe("UNAUTHORIZED");
    expect(await refusal(unsubscribeToken(person.id, PROBE_TYPE, `${SECRET}x`))).toBe(
      "UNAUTHORIZED",
    );
    expect(await emailChoice(person, PROBE_TYPE)).toBe(true);
  });

  it("never turns a mandatory email off", async () => {
    const person = await insertTestUser();
    await unsubscribe(
      testAddress("203.0.113.3"),
      unsubscribeToken(person.id, NOTICE_TYPE, SECRET),
      EMAIL_REGISTRY,
    );
    expect(await emailOn(person, NOTICE_TYPE)).toBe(true);
  });

  const post = (token: string | null, init: RequestInit = {}) =>
    app.request(
      `http://localhost/api/v1/public/notifications/unsubscribe${token === null ? "" : `?token=${encodeURIComponent(token)}`}`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
        ...init,
      },
    );

  it("answers a mail client's form 204 without a session, and a GET changes nothing", async () => {
    const person = await insertTestUser();
    const token = unsubscribeToken(person.id, PROBE_TYPE, SECRET);
    const got = await app.request(
      `http://localhost/api/v1/public/notifications/unsubscribe?token=${encodeURIComponent(token)}`,
    );
    expect(got.status).toBe(405);
    expect(await revisionOf(person)).toBeUndefined();
    expect((await post(token)).status).toBe(204);
    expect(await revisionOf(person)).toBe(2);
  });

  it("answers each of 20 valid tokens posted from one address, as a mail provider's servers post them", async () => {
    const answers: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const person = await insertTestUser();
      answers.push((await post(unsubscribeToken(person.id, PROBE_TYPE, SECRET))).status);
    }
    expect(answers).toEqual(Array.from({ length: 20 }, () => 204));
  });

  it("keeps a budget per address for tokens that do not hold", async () => {
    const person = await insertTestUser();
    const forged = `${unsubscribeToken(person.id, PROBE_TYPE, SECRET)}x`;
    const answers: number[] = [];
    for (let i = 0; i < 11; i += 1) answers.push((await post(forged)).status);
    expect(answers.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 401));
    expect(answers[10]).toBe(429);
  });

  it("keeps one budget for the addresses of one IPv6 /64", async () => {
    const person = await insertTestUser();
    const forged = `${unsubscribeToken(person.id, PROBE_TYPE, SECRET)}x`;
    const answers: number[] = [];
    for (let i = 1; i <= 11; i += 1)
      answers.push(
        (
          await post(forged, {
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              "x-forwarded-for": `2001:db8:12:3400::${i.toString(16)}`,
            },
          })
        ).status,
      );
    expect(answers.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 401));
    expect(answers[10]).toBe(429);
  });

  it("refuses a request without its token, or with one altered, 401", async () => {
    const person = await insertTestUser();
    expect((await post(null)).status).toBe(401);
    expect((await post(`${unsubscribeToken(person.id, PROBE_TYPE, SECRET)}x`)).status).toBe(401);
  });
});

describe("Resend's events", () => {
  /** A callback as Svix signs it for Resend. */
  function signed(
    eventId: string,
    event: { type: string; created_at?: string; data?: Record<string, unknown> },
    at = Math.floor(Date.now() / 1000),
  ) {
    const body = JSON.stringify(event);
    return {
      body,
      headers: new Headers({
        "content-type": "application/json",
        "svix-id": eventId,
        "svix-timestamp": String(at),
        "svix-signature": signStandardWebhook(WEBHOOK_SECRET, {
          id: eventId,
          timestamp: at,
          body,
        }),
      }),
    };
  }

  const call = ({ body, headers }: { body: string; headers: Headers }) =>
    app.request("http://localhost/api/v1/webhooks/resend", { method: "POST", headers, body });

  async function sentTo(person: TestUser, type = PROBE_TYPE): Promise<string> {
    const id = await notified(person, type);
    const { origin } = await resend();
    const email = senderAt(origin);
    await planDeliveries(id, new Date(), { email }, EMAIL_REGISTRY);
    await drainAll({ senders: { email }, registry: EMAIL_REGISTRY });
    const row = await emailRow(id);
    if (row?.status !== "sent" || !row.providerRef) throw new Error("the email was sent");
    return row.providerRef;
  }

  it("marks a sent email delivered", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await sentTo(person);
    const answer = await call(
      signed("msg_1", { type: "email.delivered", data: { email_id: ref } }),
    );
    expect(answer.status).toBe(204);
    const row = (
      await db
        .select()
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.providerRef, ref))
    )[0];
    expect(row?.status).toBe("delivered");
    expect(row?.deliveredAt).not.toBeNull();
  });

  /** Resend's bounce of the email `ref`, sent to `to`. */
  const bounce = (id: string, ref: string, type: string, to?: string) =>
    signed(id, {
      type: "email.bounced",
      data: { email_id: ref, ...(to ? { to: [to] } : {}), bounce: { type, subType: "General" } },
    });

  /** A notification of `type` for `person`, planned against a sender that sends nothing. */
  async function plannedAfter(person: TestUser, type = PROBE_TYPE) {
    const id = await notified(person, type);
    await planDeliveries(id, new Date(), { email: senderAt("http://127.0.0.1:9") }, EMAIL_REGISTRY);
    return emailRow(id);
  }

  it("fails a transiently bounced email and stops nothing", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await sentTo(person);
    const event = bounce("msg_2", ref, "Transient");
    await receiveResendCallback(event.body, event.headers, EMAIL_REGISTRY);
    expect(
      (
        await db
          .select()
          .from(notificationDeliveries)
          .where(eq(notificationDeliveries.providerRef, ref))
      )[0],
    ).toMatchObject({ status: "failed", reason: "bounced" });
    expect(await plannedAfter(person)).toMatchObject({ status: "pending" });
  });

  it("stops the address on a permanent bounce, every type's email to it, the person's choices untouched", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await sentTo(person);
    const event = bounce("msg_8", ref, "Permanent", person.email);
    await receiveResendCallback(event.body, event.headers, EMAIL_REGISTRY);
    // Their choices are theirs: the stop is the address's.
    expect(await emailOn(person, PROBE_TYPE)).toBe(true);
    expect(await revisionOf(person)).not.toBe(2);
    expect(await plannedAfter(person)).toMatchObject({
      status: "skipped",
      reason: "address_stopped",
    });
    // A mandatory type, as one added after the stop, is not sent to it either.
    expect(await plannedAfter(person, NOTICE_TYPE)).toMatchObject({
      status: "skipped",
      reason: "address_stopped",
    });
  });

  it("stops the address the bounce names: an old address's, arriving after a change, leaves the new one sent to", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await sentTo(person);
    await db
      .update(user)
      .set({ email: `new-${person.email}` })
      .where(eq(user.id, person.id));
    const event = bounce("msg_11", ref, "Permanent", person.email);
    await receiveResendCallback(event.body, event.headers, EMAIL_REGISTRY);
    expect(await plannedAfter(person)).toMatchObject({ status: "pending" });
  });

  it("stops nothing on a permanent bounce that names no address", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await sentTo(person);
    const event = bounce("msg_12", ref, "Permanent");
    await receiveResendCallback(event.body, event.headers, EMAIL_REGISTRY);
    expect(await plannedAfter(person)).toMatchObject({ status: "pending" });
  });

  it("lifts the stop once the person's address changed", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await sentTo(person);
    const event = bounce("msg_9", ref, "Permanent", person.email);
    await receiveResendCallback(event.body, event.headers, EMAIL_REGISTRY);
    await db
      .update(user)
      .set({ email: `new-${person.email}` })
      .where(eq(user.id, person.id));
    expect(await plannedAfter(person)).toMatchObject({ status: "pending" });
  });

  it("fails a complained email, and a complaint sent again changes nothing", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await sentTo(person);
    const complaint = signed("msg_3", { type: "email.complained", data: { email_id: ref } });
    await receiveResendCallback(complaint.body, complaint.headers, EMAIL_REGISTRY);
    expect(await emailOn(person, PROBE_TYPE)).toBe(false);
    // The person turns it on again; Resend sends the same event again.
    await withEmail(person);
    const again = signed("msg_3", { type: "email.complained", data: { email_id: ref } });
    await receiveResendCallback(again.body, again.headers, EMAIL_REGISTRY);
    expect(await emailOn(person, PROBE_TYPE)).toBe(true);
  });

  /** A sent email its person marked opened, as `POST /notifications/{id}/opened` marks it. */
  async function openedBy(person: TestUser): Promise<string> {
    const ref = await sentTo(person);
    const [row] = await db
      .select({ notificationId: notificationDeliveries.notificationId })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.providerRef, ref));
    await markOpened(
      { userId: person.id, impersonatedBy: null },
      row?.notificationId ?? "",
      "email",
    );
    return ref;
  }

  it("stops the address on a permanent bounce of an email its person marked opened", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await openedBy(person);
    const event = bounce("msg_13", ref, "Permanent", person.email);
    await receiveResendCallback(event.body, event.headers, EMAIL_REGISTRY);
    expect(await plannedAfter(person)).toMatchObject({
      status: "skipped",
      reason: "address_stopped",
    });
  });

  it("turns email off on a complaint about an email its person marked opened", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await openedBy(person);
    const complaint = signed("msg_14", { type: "email.complained", data: { email_id: ref } });
    await receiveResendCallback(complaint.body, complaint.headers, EMAIL_REGISTRY);
    expect(await emailOn(person, PROBE_TYPE)).toBe(false);
  });

  it("acknowledges and records an event for no row, and one it does not handle", async () => {
    const early = await call(
      signed("msg_4", { type: "email.delivered", data: { email_id: "email_unknown" } }),
    );
    expect(early.status).toBe(204);
    const opened = await call(signed("msg_5", { type: "email.opened", data: { email_id: "x" } }));
    expect(opened.status).toBe(204);
    const ids = (await db.select({ id: notificationEmailEvents.id }).from(notificationEmailEvents))
      .map((row) => row.id)
      .sort();
    expect(ids).toEqual(["msg_4", "msg_5"]);
  });

  it("answers 503, recording nothing, an event that may name an email whose id is not written yet", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const id = await notified(person);
    await planDeliveries(id, new Date(), { email: senderAt("http://127.0.0.1:9") }, EMAIL_REGISTRY);
    // Its send runs: leased, Resend's id not written yet.
    await db
      .update(notificationDeliveries)
      .set({ leaseUntil: sql`now() + interval '5 minutes'` })
      .where(eq(notificationDeliveries.notificationId, id));
    const answer = await call(
      signed("msg_10", {
        type: "email.delivered",
        created_at: new Date().toISOString(),
        data: { email_id: "email_not_yet" },
      }),
    );
    expect(answer.status).toBe(503);
    expect(await db.select().from(notificationEmailEvents)).toEqual([]);
  });

  describe("the 503's window: the lease, and a margin for Resend's clock either side", () => {
    /** An email delivery leased, Resend's id not written yet. */
    async function inFlight() {
      const person = await insertTestUser();
      await withEmail(person);
      const id = await notified(person);
      await planDeliveries(
        id,
        new Date(),
        { email: senderAt("http://127.0.0.1:9") },
        EMAIL_REGISTRY,
      );
      await db
        .update(notificationDeliveries)
        .set({ leaseUntil: sql`now() + interval '5 minutes'` })
        .where(eq(notificationDeliveries.notificationId, id));
    }
    const window = (DELIVERY_LEASE_SECONDS + RESEND_CLOCK_SKEW_SECONDS) * SECOND;
    // Our clock held still, each event dated against it.
    const now = new Date();
    beforeEach(() => setSystemTime(now));
    afterEach(() => setSystemTime());
    const event = (id: string, createdAt?: Date) =>
      signed(id, {
        type: "email.delivered",
        ...(createdAt ? { created_at: createdAt.toISOString() } : {}),
        data: { email_id: "email_not_yet" },
      });

    it("answers 503 an event dated within the lease and the margin", async () => {
      await inFlight();
      const within = new Date(now.getTime() - window + 5 * SECOND);
      expect((await call(event("msg_w1", within))).status).toBe(503);
    });

    it("answers 503 an event dated ahead of our clock by less than the margin", async () => {
      await inFlight();
      const ahead = new Date(now.getTime() + (RESEND_CLOCK_SKEW_SECONDS - 5) * SECOND);
      expect((await call(event("msg_w2", ahead))).status).toBe(503);
    });

    it("acknowledges and records an event older than the lease and the margin", async () => {
      await inFlight();
      const old = new Date(now.getTime() - window - 5 * SECOND);
      expect((await call(event("msg_w3", old))).status).toBe(204);
      expect((await db.select().from(notificationEmailEvents)).map((row) => row.id)).toEqual([
        "msg_w3",
      ]);
    });

    it("acknowledges an event that carries no date", async () => {
      await inFlight();
      expect((await call(event("msg_w4"))).status).toBe(204);
    });
  });

  it("leaves a stop standing when a late bounce names an address the person no longer has", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    // Each fake answers its first email `email_1`: the old one renamed, so each bounce finds its own.
    const old = "email_to_the_old_address";
    await db
      .update(notificationDeliveries)
      .set({ providerRef: old })
      .where(eq(notificationDeliveries.providerRef, await sentTo(person)));
    await db
      .update(user)
      .set({ email: `new-${person.email}` })
      .where(eq(user.id, person.id));
    const present = await sentTo(person);
    expect(present).not.toBe(old);
    const stop = bounce("msg_13", present, "Permanent", `NEW-${person.email}`);
    await receiveResendCallback(stop.body, stop.headers, EMAIL_REGISTRY);
    const late = bounce("msg_14", old, "Permanent", person.email);
    await receiveResendCallback(late.body, late.headers, EMAIL_REGISTRY);
    expect(await plannedAfter(person)).toMatchObject({
      status: "skipped",
      reason: "address_stopped",
    });
  });

  it("fails an email Resend suppressed, and stops the address again", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await sentTo(person);
    const event = signed("msg_15", {
      type: "email.suppressed",
      data: {
        email_id: ref,
        to: [person.email],
        suppressed: { type: "OnAccountSuppressionList", message: "On the suppression list" },
      },
    });
    await receiveResendCallback(event.body, event.headers, EMAIL_REGISTRY);
    expect(
      (
        await db
          .select()
          .from(notificationDeliveries)
          .where(eq(notificationDeliveries.providerRef, ref))
      )[0],
    ).toMatchObject({ status: "failed", reason: "suppressed" });
    expect(await plannedAfter(person)).toMatchObject({
      status: "skipped",
      reason: "address_stopped",
    });
  });

  it("refuses an unsigned callback, and a replay past the tolerance", async () => {
    const person = await insertTestUser();
    await withEmail(person);
    const ref = await sentTo(person);
    const event = { type: "email.delivered", data: { email_id: ref } };
    const unsigned = signed("msg_6", event);
    unsigned.headers.set("svix-signature", "v1,bm90IGEgc2lnbmF0dXJl");
    expect((await call(unsigned)).status).toBe(401);
    const stale = signed("msg_6", event, Math.floor(Date.now() / 1000) - 3600);
    expect((await call(stale)).status).toBe(401);
    expect(
      (await emailRow((await db.select().from(notificationDeliveries))[0]?.notificationId ?? ""))
        ?.status,
    ).toBe("sent");
  });

  it("answers 404 while no webhook secret is set", async () => {
    const off = spyOn(resendWebhook, "resendWebhookConfigured").mockReturnValue(false);
    try {
      const answer = await call(
        signed("msg_7", { type: "email.delivered", data: { email_id: "x" } }),
      );
      expect(answer.status).toBe(404);
    } finally {
      off.mockRestore();
    }
  });
});
