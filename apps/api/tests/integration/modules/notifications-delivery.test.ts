import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { peerPerTest } from "@app/testing/peer";
import { LIMITS } from "@app/types";
import { and, eq, sql } from "drizzle-orm";
import {
  notificationDeliveries,
  notificationPreferences,
  notificationSettings,
  notifications,
} from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { migrateJobs } from "../../../src/integrations/pg-boss";
import * as resend from "../../../src/integrations/resend/client";
import {
  createResendBatchSender,
  createResendSender,
  EmailRefused,
  RECEIVES_NO_MAIL,
} from "../../../src/integrations/resend/client";
import {
  deliverNotificationJob,
  notify,
  sendDeleteAccountEmail,
  sendInvitationEmail,
  sendOtpEmail,
  sendVerifyNewEmail,
} from "../../../src/modules/notifications";
import {
  pauseDrain,
  spendForAccountEmail,
  spendShared,
} from "../../../src/modules/notifications/budget";
import type {
  ChannelSender,
  ChannelSenders,
  SendOutcome,
} from "../../../src/modules/notifications/channel";
import { planDeliveries } from "../../../src/modules/notifications/delivery";
import { emailChannelSender } from "../../../src/modules/notifications/email-channel";
import { claimRequest, settleDeliveries } from "../../../src/modules/notifications/queries";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, jobsConnection, resetDb, whileLocked } from "../../helpers/db";
import {
  grantTo,
  insertTestOrganization,
  insertTestUser,
  type TestUser,
} from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import {
  drainAll,
  EMAIL_REGISTRY,
  fakeClock,
  makeDue,
  NOTICE_TYPE,
  noticeParams,
  PROBE_REGISTRY,
  PROBE_TYPE,
  probeParams,
} from "../../helpers/notifications";

/** A provider stand-in that answers what the test scripts and records each send. */
function scriptedSender(...answers: SendOutcome[]): ChannelSender & { sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    deadlineSeconds: 10,
    async send(delivery) {
      sent.push(delivery.id);
      return answers.shift() ?? { kind: "sent", providerRef: `ref-${sent.length}` };
    },
  };
}

async function archived(person: TestUser, organizationId: string): Promise<string> {
  const [id] = await withTransaction((tx) =>
    notify(
      PROBE_TYPE,
      { to: person.id, grant: grantTo(organizationId), params: probeParams() },
      tx,
      PROBE_REGISTRY,
    ),
  );
  if (!id) throw new Error("notify() wrote a row");
  return id;
}

const deliveries = async (notificationId: string) =>
  (
    await db
      .select({
        channel: notificationDeliveries.channel,
        status: notificationDeliveries.status,
        reason: notificationDeliveries.reason,
        attempts: notificationDeliveries.attempts,
        dueAt: notificationDeliveries.dueAt,
      })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationId, notificationId))
  ).sort((a, b) => a.channel.localeCompare(b.channel));

/** The person turns email on for the type, so a fake email sender has a row to send. */
const withEmail = (person: TestUser) =>
  db
    .insert(notificationPreferences)
    .values({ userId: person.id, type: PROBE_TYPE, channel: "email", enabled: true });

sendsJobs([deliverNotificationJob.name]);

beforeEach(async () => {
  await resetDb();
  await migrateJobs(jobsConnection(), [deliverNotificationJob.name]);
  clearTestUser();
});

async function member(overrides: Partial<TestUser> = {}) {
  const person = await insertTestUser(overrides);
  const org = await insertTestOrganization(person.id);
  return { person, org };
}

describe("planDeliveries()", () => {
  it("writes each channel once: in-app delivered, a channel without its sender skipped unconfigured", async () => {
    const { person, org } = await member();
    const id = await archived(person, org.id);
    const now = new Date();
    await planDeliveries(id, now, {}, PROBE_REGISTRY);
    await planDeliveries(id, now, {}, PROBE_REGISTRY);
    expect(
      (await deliveries(id)).map(({ channel, status, reason }) => ({ channel, status, reason })),
    ).toEqual([
      { channel: "email", status: "skipped", reason: "preference" },
      { channel: "in_app", status: "delivered", reason: null },
      { channel: "push", status: "skipped", reason: "unconfigured" },
    ]);
  });

  it("skips email for a guest, whose account holds no proven address", async () => {
    const { person, org } = await member({ isAnonymous: true, emailVerified: false });
    await withEmail(person);
    const id = await archived(person, org.id);
    await planDeliveries(id, new Date(), { email: scriptedSender() }, PROBE_REGISTRY);
    expect((await deliveries(id)).find((row) => row.channel === "email")).toMatchObject({
      status: "skipped",
      reason: "no_address",
    });
  });

  it("skips every channel of a person who left the organization since, and of stored parameters its type refuses", async () => {
    const { person, org } = await member();
    const left = await archived(person, org.id);
    await db.execute(sql`delete from member where user_id = ${person.id}`);
    await planDeliveries(left, new Date(), {}, PROBE_REGISTRY);
    expect(new Set((await deliveries(left)).map((row) => row.reason))).toEqual(
      new Set(["left_organization"]),
    );

    const [bad] = await db
      .insert(notifications)
      .values({ userId: person.id, type: PROBE_TYPE, params: { subjectId: 7 }, inInbox: true })
      .returning({ id: notifications.id });
    await planDeliveries(bad?.id ?? "", new Date(), {}, PROBE_REGISTRY);
    expect(new Set((await deliveries(bad?.id ?? "")).map((row) => row.reason))).toEqual(
      new Set(["invalid_params"]),
    );
  });

  it("holds an email until the end of the person's quiet hours, in their zone", async () => {
    const { person, org } = await member();
    await withEmail(person);
    // 22:00 to 07:00 in Paris; 23:30 there on 2026-01-15 is 22:30 UTC.
    await db
      .insert(notificationSettings)
      .values({ userId: person.id, timeZone: "Europe/Paris", quietFrom: 1320, quietTo: 420 });
    const id = await archived(person, org.id);
    const now = new Date("2026-01-15T22:30:00Z");
    const email = scriptedSender();
    await planDeliveries(id, now, { email }, PROBE_REGISTRY);
    const held = (await deliveries(id)).find((row) => row.channel === "email");
    expect(held).toMatchObject({ status: "pending", reason: "quiet_hours" });
    expect(held?.dueAt.toISOString()).toBe("2026-01-16T06:00:00.000Z");

    // Its end still to come, by the database's clock: not sent; come, sent.
    await db
      .update(notificationDeliveries)
      .set({ dueAt: sql`now() + interval '1 hour'` })
      .where(eq(notificationDeliveries.notificationId, id));
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(email.sent).toEqual([]);
    await makeDue();
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(email.sent).toHaveLength(1);
  });

  it("sends an urgent notice through quiet hours at once, while the probe of the same moment waits", async () => {
    const { person, org } = await member();
    await withEmail(person);
    await db
      .insert(notificationSettings)
      .values({ userId: person.id, timeZone: "Europe/Paris", quietFrom: 1320, quietTo: 420 });
    const now = new Date("2026-01-15T22:30:00Z");
    const [notice] = await withTransaction((tx) =>
      notify(
        NOTICE_TYPE,
        { to: person.id, grant: grantTo(org.id), params: noticeParams() },
        tx,
        EMAIL_REGISTRY,
      ),
    );
    const probe = await archived(person, org.id);
    const email = scriptedSender();
    await planDeliveries(notice ?? "", now, { email }, EMAIL_REGISTRY);
    await planDeliveries(probe, now, { email }, EMAIL_REGISTRY);
    const emailOf = async (id: string) =>
      (await deliveries(id)).find((row) => row.channel === "email");
    const urgent = await emailOf(notice ?? "");
    expect(urgent).toMatchObject({ status: "pending", reason: null });
    // Due at once, by the database's clock, as the row was written.
    const [written] = await db
      .select({ dueAt: notificationDeliveries.dueAt, createdAt: notificationDeliveries.createdAt })
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.notificationId, notice ?? ""),
          eq(notificationDeliveries.channel, "email"),
        ),
      );
    expect(written?.dueAt).toEqual(written?.createdAt ?? new Date(0));
    expect(await emailOf(probe)).toMatchObject({ status: "pending", reason: "quiet_hours" });
    expect((await emailOf(probe))?.dueAt.toISOString()).toBe("2026-01-16T06:00:00.000Z");
  });
});

describe("drainChannel()", () => {
  async function pendingEmail(senders: ChannelSenders) {
    const { person, org } = await member();
    await withEmail(person);
    const id = await archived(person, org.id);
    await planDeliveries(id, new Date(), senders, PROBE_REGISTRY);
    return id;
  }

  it("sends a due delivery once, and writes the provider's id", async () => {
    const email = scriptedSender();
    const id = await pendingEmail({ email });
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(email.sent).toHaveLength(1);
    const [row] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationId, id))
      .then((rows) => rows.filter((r) => r.channel === "email"));
    expect(row).toMatchObject({ status: "sent", providerRef: "ref-1", attempts: 1 });
  });

  it("waits a refusal's Retry-After, then sends again; fails once its attempts are spent", async () => {
    const answers: SendOutcome[] = Array.from({ length: LIMITS.deliveryAttempts }, () => ({
      kind: "transient",
      code: "429",
      retryAfterMs: 120_000,
    }));
    const email = scriptedSender(...answers);
    const id = await pendingEmail({ email });
    const start = new Date();
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    const waiting = (await deliveries(id)).find((row) => row.channel === "email");
    expect(waiting).toMatchObject({ status: "pending", reason: "429", attempts: 1 });
    expect(waiting?.dueAt.getTime()).toBeGreaterThanOrEqual(start.getTime() + 120_000);
    // Before its wait: not sent again.
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(email.sent).toHaveLength(1);

    for (let attempt = 2; attempt <= LIMITS.deliveryAttempts; attempt += 1) {
      await makeDue();
      await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    }
    expect((await deliveries(id)).find((row) => row.channel === "email")).toMatchObject({
      status: "failed",
      reason: "429",
      attempts: LIMITS.deliveryAttempts,
    });
  });

  it("fails at once a send refused for good", async () => {
    const email = scriptedSender({ kind: "failed", code: "invalid_address" });
    const id = await pendingEmail({ email });
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect((await deliveries(id)).find((row) => row.channel === "email")).toMatchObject({
      status: "failed",
      reason: "invalid_address",
    });
  });

  it("leaves a claimed delivery to its drain until its lease lapses, then sends it again", async () => {
    const email = scriptedSender();
    const id = await pendingEmail({ email });
    // A drain claimed it and died: its lease runs.
    await db
      .update(notificationDeliveries)
      .set({ leaseUntil: sql`now() + interval '5 minutes'` })
      .where(eq(notificationDeliveries.notificationId, id));
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(email.sent).toEqual([]);
    await db
      .update(notificationDeliveries)
      .set({ leaseUntil: sql`now() - interval '1 second'` })
      .where(eq(notificationDeliveries.notificationId, id));
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(email.sent).toHaveLength(1);
  });
});

describe("a drain's lease", () => {
  async function pendingEmailFor() {
    const { person, org } = await member();
    await withEmail(person);
    const id = await archived(person, org.id);
    await planDeliveries(id, new Date(), { email: scriptedSender() }, PROBE_REGISTRY);
  }

  it("sends each row once when a batch's sends outlast what one lease over the batch would hold", async () => {
    for (let i = 0; i < 3; i += 1) await pendingEmailFor();
    const sent: string[] = [];
    let other: Promise<void> | null = null;
    const slow: ChannelSender = {
      deadlineSeconds: 10,
      async send(delivery) {
        sent.push(delivery.id);
        if (!other) {
          // Past the queue's lease, every lease but this send's lapses, and a second drain runs.
          await db
            .update(notificationDeliveries)
            .set({ leaseUntil: sql`now() - interval '1 second'` })
            .where(
              sql`${notificationDeliveries.id} <> ${delivery.id} and ${notificationDeliveries.leaseUntil} is not null`,
            );
          other = drainAll({ senders: { email: slow }, registry: PROBE_REGISTRY });
          await other;
        }
        return { kind: "sent" };
      },
    };
    await drainAll({ senders: { email: slow }, registry: PROBE_REGISTRY });
    expect(sent).toHaveLength(3);
    expect(new Set(sent).size).toBe(3);
  });

  it("refuses a settle under a lease that lapsed and was taken again", async () => {
    await pendingEmailFor();
    const [row] = await db
      .select({ id: notificationDeliveries.id })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.channel, "email"));
    const id = row?.id ?? "";
    const claim = () =>
      withTransaction((tx) => claimRequest("email", { batch: 1, claim: 1 }, 300, tx));
    const sent = { status: "sent", sent: true } as const;
    const first = await claim();
    await db
      .update(notificationDeliveries)
      .set({ leaseUntil: sql`now() - interval '1 second'` })
      .where(eq(notificationDeliveries.id, id));
    const second = await claim();
    if (!first || !second) throw new Error("both drains leased it in turn");
    const settleUnder = (taken: typeof first) =>
      settleDeliveries(
        taken.lease,
        taken.rows.map((one) => ({ id: one.id, attempts: one.attempts, outcome: sent })),
      );
    expect(await settleUnder(first)).toEqual([]);
    expect(
      (await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id)))[0]
        ?.status,
    ).toBe("pending");
    expect(await settleUnder(second)).toHaveLength(1);
  });

  it("skips a send whose person left the organization between its plan and its send", async () => {
    const email = scriptedSender();
    const { person, org } = await member();
    await withEmail(person);
    const id = await archived(person, org.id);
    await planDeliveries(id, new Date(), { email }, PROBE_REGISTRY);
    await db.execute(sql`delete from member where user_id = ${person.id}`);
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(email.sent).toEqual([]);
    expect((await deliveries(id)).find((delivery) => delivery.channel === "email")).toMatchObject({
      status: "skipped",
      reason: "left_organization",
    });
  });
});

describe("two drains at once", () => {
  it("skips a delivery another drain holds, never waiting on it", async () => {
    const email = scriptedSender();
    const { person, org } = await member();
    await withEmail(person);
    const id = await archived(person, org.id);
    await planDeliveries(id, new Date(), { email }, PROBE_REGISTRY);
    await whileLocked(
      (tx) => tx`select id from notification_deliveries where channel = 'email' for update`,
      () => drainAll({ senders: { email }, registry: PROBE_REGISTRY }),
      { waiters: 0 },
    );
    expect(email.sent).toEqual([]);
  });
});

describe("the email channel against Resend's fake", () => {
  const provider = peerPerTest();

  /** One request Resend's fake received. */
  interface Posted {
    path: string;
    key: string | null;
    count: number;
    to: string[];
    second: number;
    /** The request's body as it was sent, which a repeat under one key must match. */
    body: string;
  }

  /** Records each request in order and answers an id, or what `refuse` answers. */
  async function resendFake(
    log: string[],
    {
      clock = fakeClock(),
      refuse,
    }: {
      clock?: ReturnType<typeof fakeClock>;
      refuse?: (post: Posted) => Response | null;
    } = {},
  ) {
    const posted: Posted[] = [];
    const origin = await provider(async (request) => {
      const text = await request.text();
      const body = JSON.parse(text) as { to: string } | { to: string }[];
      const path = new URL(request.url).pathname;
      const messages = Array.isArray(body) ? body : [body];
      const post: Posted = {
        path,
        key: request.headers.get("idempotency-key"),
        count: messages.length,
        to: messages.map((message) => message.to),
        second: Math.floor(clock.now() / 1000),
        body: text,
      };
      posted.push(post);
      log.push("drain");
      const refusal = refuse?.(post);
      if (refusal) return refusal;
      return path === "/emails/batch"
        ? Response.json({
            data: Array.from({ length: post.count }, (_, i) => ({ id: `b_${posted.length}_${i}` })),
          })
        : Response.json({ id: `email_${posted.length}` });
    });
    const options = {
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 2_000,
      baseUrl: origin,
    };
    return {
      posted,
      clock,
      send: createResendSender(options),
      sendBatch: createResendBatchSender(options),
    };
  }

  /** A broadcast's notification for a person of their own, its email turned on and planned. */
  async function broadcastTo(
    broadcastId: string,
    senders: ChannelSenders,
    overrides: Partial<TestUser> = {},
  ) {
    const person = await insertTestUser(overrides);
    await withEmail(person);
    const [row] = await db
      .insert(notifications)
      .values({
        userId: person.id,
        type: PROBE_TYPE,
        params: probeParams(),
        inInbox: true,
        broadcastId,
      })
      .returning({ id: notifications.id });
    await planDeliveries(row?.id ?? "", new Date(), senders, PROBE_REGISTRY);
    return row?.id ?? "";
  }

  it("sends a broadcast's emails by the batch endpoint, one request, its key the batch's", async () => {
    const fake = await resendFake([]);
    const email = emailChannelSender({ ...fake, budget: { perSecond: 2, authPerSecond: 1 } });
    const broadcast = crypto.randomUUID();
    const ids = [];
    for (let i = 0; i < 3; i += 1) ids.push(await broadcastTo(broadcast, { email }));
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(fake.posted).toHaveLength(1);
    expect(fake.posted[0]).toMatchObject({ path: "/emails/batch", count: 3 });
    expect(fake.posted[0]?.key).toMatch(/^batch-[0-9a-f]{64}$/);
    for (const id of ids)
      expect((await deliveries(id)).find((row) => row.channel === "email")?.status).toBe("sent");
  });

  it("sends a row again under the same Idempotency-Key when its write after Resend's answer failed", async () => {
    const fake = await resendFake([]);
    let first = true;
    const email = emailChannelSender({
      budget: { perSecond: 2, authPerSecond: 1 },
      // Resend answered; the row's write then fails, as a lapsed lease makes it.
      send: async (message, options) => {
        const answer = await fake.send(message, options);
        if (first) {
          first = false;
          await db
            .update(notificationDeliveries)
            .set({ leaseUntil: sql`now() - interval '1 second'` });
        }
        return answer;
      },
    });
    const { person, org } = await member();
    await withEmail(person);
    const id = await archived(person, org.id);
    await planDeliveries(id, new Date(), { email }, PROBE_REGISTRY);
    // The next claim asks Resend again under the same key, and Resend answers as before.
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(fake.posted).toHaveLength(2);
    const [row] = await db
      .select({ id: notificationDeliveries.id, status: notificationDeliveries.status })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.channel, "email"));
    expect(row?.status).toBe("sent");
    expect(fake.posted.map((post) => post.key)).toEqual([row?.id ?? "", row?.id ?? ""]);
  });

  const refusedBatch = (status: number) =>
    Response.json({ statusCode: status, name: "validation_error", message: "refused" }, { status });

  it("sends a batch Resend refused for good again one by one, each under its own id: only the faulty row fails", async () => {
    const fake = await resendFake([], {
      refuse: (post) =>
        post.path === "/emails/batch" || post.to.some((to) => to.startsWith("faulty"))
          ? refusedBatch(422)
          : null,
    });
    const email = emailChannelSender({ ...fake, budget: { perSecond: 10, authPerSecond: 1 } });
    const broadcast = crypto.randomUUID();
    const good = await broadcastTo(broadcast, { email });
    const faulty = await broadcastTo(broadcast, { email }, { email: "faulty@test.dev" });
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    const status = async (id: string) =>
      (await deliveries(id)).find((row) => row.channel === "email")?.status;
    expect(await status(good)).toBe("sent");
    expect(await status(faulty)).toBe("failed");
    const singles = fake.posted.filter((post) => post.path === "/emails");
    const ids = await db
      .select({ id: notificationDeliveries.id })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.channel, "email"));
    expect(singles.map((post) => post.key).sort()).toEqual(ids.map((row) => row.id).sort());
  });

  it("fails for good a row whose domain receives no mail, never sent, and sends the batch's others alone", async () => {
    const fake = await resendFake([]);
    const email = emailChannelSender({ ...fake, budget: { perSecond: 10, authPerSecond: 1 } });
    const broadcast = crypto.randomUUID();
    const good = await broadcastTo(broadcast, { email });
    const reserved = await broadcastTo(broadcast, { email }, { email: "member@example.com" });
    const quiet = spyOn(console, "log").mockImplementation(() => {});
    try {
      await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    } finally {
      quiet.mockRestore();
    }
    const row = async (id: string) => (await deliveries(id)).find((one) => one.channel === "email");
    expect(await row(good)).toMatchObject({ status: "sent" });
    expect(await row(reserved)).toMatchObject({ status: "failed", reason: RECEIVES_NO_MAIL });
    expect(fake.posted.flatMap((post) => post.to)).toEqual([expect.stringMatching(/@test\.dev$/)]);
  });

  it("answers a sign-in code to a domain that receives no mail as an unconfigured send: nothing sent, the code in the dev line", async () => {
    const fake = await resendFake([]);
    const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
    const otp = spyOn(resend, "sendWithResend").mockImplementation((message) => fake.send(message));
    const lines: string[] = [];
    const logged = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    });
    // The drains' share is none: a skip that spent the one send a second would leave nothing.
    const budget = { perSecond: 1, authPerSecond: 1, clock: fakeClock() };
    try {
      await sendOtpEmail(
        { email: "owner@example.com", otp: "123456", type: "sign-in", locale: "fr" },
        budget,
      );
      expect(otp).not.toHaveBeenCalled();
      expect(await spendForAccountEmail(budget)).toBe(true);
    } finally {
      configured.mockRestore();
      otp.mockRestore();
      logged.mockRestore();
    }
    expect(fake.posted).toHaveLength(0);
    expect(
      lines.some((line) => line.includes("email skipped") && line.includes("example.com")),
    ).toBe(true);
    expect(
      lines.some((line) => line.startsWith("[email:dev]") && line.includes("code=123456")),
    ).toBe(true);
  });

  const emailRows = () =>
    db
      .select({
        status: notificationDeliveries.status,
        attempts: notificationDeliveries.attempts,
        providerRef: notificationDeliveries.providerRef,
      })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.channel, "email"));

  const batches = (posted: Posted[]) => posted.filter((post) => post.path === "/emails/batch");

  it("asks once more, in the same run, a batch whose answer was lost: the same key and body, its budget spent again, each row sent once", async () => {
    let lost = true;
    const fake = await resendFake([], {
      refuse: (post) => {
        if (post.path !== "/emails/batch" || !lost) return null;
        lost = false;
        // Resend took the batch; its answer never came back.
        return refusedBatch(503);
      },
    });
    // One request a second for the drain: a second try is a second request.
    const budget = { perSecond: 2, authPerSecond: 1, clock: fake.clock };
    const email = emailChannelSender({ ...fake, budget });
    const broadcast = crypto.randomUUID();
    for (let i = 0; i < 3; i += 1) await broadcastTo(broadcast, { email });
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    const [first, second] = fake.posted;
    expect(fake.posted.map((post) => post.path)).toEqual(["/emails/batch", "/emails/batch"]);
    expect(second?.key).toBe(first?.key ?? "");
    expect(second?.body).toBe(first?.body ?? "");
    expect(second?.second).toBe((first?.second ?? 0) + 1);
    const rows = await emailRows();
    expect(rows.map((row) => row.status)).toEqual(["sent", "sent", "sent"]);
    expect(rows.map((row) => row.attempts)).toEqual([1, 1, 1]);
    expect(rows.map((row) => row.providerRef).sort()).toEqual(["b_2_0", "b_2_1", "b_2_2"]);
  });

  it("asks once more a batch Resend never answered, as one it answered 503", async () => {
    const fake = await resendFake([]);
    let unanswered = true;
    const email = emailChannelSender({
      send: fake.send,
      sendBatch: async (messages, options) => {
        if (unanswered) {
          unanswered = false;
          throw new EmailRefused(
            "the provider did not answer in time",
            { status: null, code: "resend_no_answer" },
            null,
          );
        }
        return fake.sendBatch(messages, options);
      },
      budget: { perSecond: 10, authPerSecond: 1 },
    });
    const broadcast = crypto.randomUUID();
    for (let i = 0; i < 2; i += 1) await broadcastTo(broadcast, { email });
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(fake.posted.map((post) => post.path)).toEqual(["/emails/batch"]);
    expect((await emailRows()).map((row) => row.status)).toEqual(["sent", "sent"]);
  });

  it("never asks again in its run a batch refused 429: Resend took none of it, so no attempt is counted", async () => {
    const fake = await resendFake([], {
      refuse: (post) => (post.path === "/emails/batch" ? refusedBatch(429) : null),
    });
    const email = emailChannelSender({ ...fake, budget: { perSecond: 10, authPerSecond: 1 } });
    const broadcast = crypto.randomUUID();
    for (let i = 0; i < 2; i += 1) await broadcastTo(broadcast, { email });
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(fake.posted).toHaveLength(1);
    const rows = await emailRows();
    expect(rows.map((row) => row.status)).toEqual(["pending", "pending"]);
    expect(rows.map((row) => row.attempts)).toEqual([0, 0]);
  });

  it("leaves its rows waiting, none sent alone, when the second try finds the first still being processed", async () => {
    const fake = await resendFake([], {
      refuse: (post) => {
        if (post.path !== "/emails/batch") return null;
        // Resend's answer to a key whose first request has not finished.
        return batches(fake.posted).length === 1
          ? refusedBatch(503)
          : Response.json(
              {
                statusCode: 409,
                name: "concurrent_idempotent_requests",
                message: "Another request with the same idempotency key is in progress.",
              },
              { status: 409 },
            );
      },
    });
    const email = emailChannelSender({ ...fake, budget: { perSecond: 10, authPerSecond: 1 } });
    const broadcast = crypto.randomUUID();
    for (let i = 0; i < 2; i += 1) await broadcastTo(broadcast, { email });
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    expect(fake.posted.map((post) => post.path)).toEqual(["/emails/batch", "/emails/batch"]);
    const rows = await emailRows();
    expect(rows.map((row) => row.status)).toEqual(["pending", "pending"]);
    expect(rows.map((row) => row.attempts)).toEqual([1, 1]);
  });

  it("sends a batch left unanswered twice again one by one, each once, a row gone left out", async () => {
    const fake = await resendFake([], {
      // Both tries of its run go unanswered.
      refuse: (post) => (post.path === "/emails/batch" ? refusedBatch(503) : null),
    });
    const email = emailChannelSender({ ...fake, budget: { perSecond: 10, authPerSecond: 1 } });
    const broadcast = crypto.randomUUID();
    const rows = [];
    for (let i = 0; i < 3; i += 1) rows.push(await broadcastTo(broadcast, { email }));
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    await db.delete(notifications).where(eq(notifications.id, rows[0] ?? ""));
    await makeDue();
    await drainAll({ senders: { email }, registry: PROBE_REGISTRY });
    const singles = fake.posted.filter((post) => post.path === "/emails");
    const [first, second] = batches(fake.posted);
    expect(batches(fake.posted)).toHaveLength(2);
    expect(second?.key).toBe(first?.key ?? "");
    expect(singles).toHaveLength(2);
    const left = await db
      .select({ id: notificationDeliveries.id, status: notificationDeliveries.status })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.channel, "email"));
    expect(left.map((row) => row.status)).toEqual(["sent", "sent"]);
    expect(singles.map((post) => post.key).sort()).toEqual(left.map((row) => row.id).sort());
  });

  it("keeps the drains to their share of each second, and a sign-in code sent within its own", async () => {
    // 2 a second with 1 kept for auth: two drains together send one request a second.
    const fake = await resendFake([]);
    const budget = { perSecond: 2, authPerSecond: 1, clock: fake.clock };
    const email = emailChannelSender({ ...fake, budget });
    for (let i = 0; i < 4; i += 1) await broadcastTo(crypto.randomUUID(), { email });
    const start = fake.clock.now();
    await Promise.all([
      drainAll({ senders: { email }, registry: PROBE_REGISTRY }),
      drainAll({ senders: { email }, registry: PROBE_REGISTRY }),
    ]);
    // Every send spent a second of the clock's: no more sends than seconds it passed.
    const seconds = Math.floor(fake.clock.now() / 1000) - Math.floor(start / 1000) + 1;
    expect(fake.posted).toHaveLength(4);
    expect(fake.posted.length).toBeLessThanOrEqual(seconds);

    // The drains' share of this second spent: the code goes at once, no wait.
    expect(await spendShared(budget)).toBe(false);
    const slept = fake.clock.slept.length;
    const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
    const otp = spyOn(resend, "sendWithResend").mockResolvedValue({ id: "otp" });
    try {
      await sendOtpEmail(
        { email: "person@test.dev", otp: "123456", type: "sign-in", locale: "fr" },
        budget,
      );
      expect(otp).toHaveBeenCalledTimes(1);
      expect(fake.clock.slept.length).toBe(slept);
    } finally {
      configured.mockRestore();
      otp.mockRestore();
    }
  });

  const invitationTo = (to: string) => ({
    to,
    invitationId: crypto.randomUUID(),
    inviterName: "Owner",
    organizationName: "Acme",
    role: "editor",
    locale: "fr" as const,
  });

  it("keeps the codes' share from invitations: a code goes at once after two invitations in its second", async () => {
    // 2 a second with 1 kept for codes: an invitation has the other one alone.
    const clock = fakeClock();
    const budget = { perSecond: 2, authPerSecond: 1, clock };
    const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
    const sent = spyOn(resend, "sendWithResend").mockResolvedValue({ id: "email" });
    try {
      await sendInvitationEmail(invitationTo("first@acme.dev"), budget);
      await sendInvitationEmail(invitationTo("second@acme.dev"), budget);
      const slept = clock.slept.length;
      await sendOtpEmail(
        { email: "person@acme.dev", otp: "123456", type: "sign-in", locale: "fr" },
        budget,
      );
      expect(sent).toHaveBeenCalledTimes(3);
      expect(clock.slept.length).toBe(slept);
    } finally {
      configured.mockRestore();
      sent.mockRestore();
    }
  });

  it("refuses an invitation the shared share cannot take within its waits, and sends nothing", async () => {
    const clock = fakeClock();
    const budget = { perSecond: 2, authPerSecond: 1, clock };
    await pauseDrain(60_000, budget);
    const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
    const sent = spyOn(resend, "sendWithResend").mockResolvedValue({ id: "email" });
    try {
      await expect(sendInvitationEmail(invitationTo("person@acme.dev"), budget)).rejects.toThrow();
      expect(sent).not.toHaveBeenCalled();

      // The control: a code still goes, from the share kept for it.
      await sendOtpEmail(
        { email: "person@acme.dev", otp: "123456", type: "sign-in", locale: "fr" },
        budget,
      );
      expect(sent).toHaveBeenCalledTimes(1);
    } finally {
      configured.mockRestore();
      sent.mockRestore();
    }
  });

  it("sends a person's own account emails while the shared share is full, from the share kept for them", async () => {
    const clock = fakeClock();
    // Room for both in each second's kept share, so neither waits on the other.
    const budget = { perSecond: 3, authPerSecond: 2, clock };
    await pauseDrain(60_000, budget);
    const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
    const sent = spyOn(resend, "sendWithResend").mockResolvedValue({ id: "email" });
    try {
      await sendDeleteAccountEmail(
        { to: "person@acme.dev", url: "https://app.example.test/delete", locale: "fr" },
        budget,
      );
      await sendVerifyNewEmail(
        { to: "new@acme.dev", url: "https://app.example.test/verify", locale: "fr" },
        budget,
      );
      expect(sent).toHaveBeenCalledTimes(2);
      expect(clock.slept).toEqual([]);
    } finally {
      configured.mockRestore();
      sent.mockRestore();
    }
  });

  it("sends a sign-in code Resend refused 429 once more, after its Retry-After", async () => {
    const clock = fakeClock();
    const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
    let calls = 0;
    const otp = spyOn(resend, "sendWithResend").mockImplementation(async () => {
      calls += 1;
      if (calls === 1)
        throw new EmailRefused(
          "Too many requests",
          { status: 429, code: "resend_rate_limit_exceeded", retryAfterMs: 1_000 },
          null,
        );
      return { id: "otp" };
    });
    try {
      await sendOtpEmail(
        { email: "person@test.dev", otp: "123456", type: "sign-in", locale: "fr" },
        { perSecond: 2, authPerSecond: 1, clock },
      );
    } finally {
      configured.mockRestore();
      otp.mockRestore();
    }
    expect(calls).toBe(2);
    expect(clock.slept).toContain(1_000);
  });
});
