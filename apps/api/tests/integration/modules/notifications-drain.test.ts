import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { until } from "@app/testing/wait";
import type { NotificationChannel } from "@app/types/modules/notifications/enums";
import { SECOND } from "@app/utils/time";
import { and, eq, isNull, sql } from "drizzle-orm";
import { runAsJob } from "../../../src/common/job-context";
import { wake } from "../../../src/db/jobs";
import { journalEntries } from "../../../src/db/migration-journal";
import { rawRows } from "../../../src/db/returning";
import {
  devices,
  notificationDeliveries,
  notificationPreferences,
  notifications,
} from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { JOBS_SCHEMA, migrateJobs } from "../../../src/integrations/pg-boss";
import { startWorker, type Worker } from "../../../src/jobs/start-worker";
import { WORKER_STOP } from "../../../src/jobs/stop-plan";
import { wakeJobs } from "../../../src/jobs/worker-jobs";
import { deliverNotificationJob, notify, notifyInBulk } from "../../../src/modules/notifications";
import { pauseDrain, spendShared } from "../../../src/modules/notifications/budget";
import type {
  ChannelSender,
  ChannelSenders,
  Outgoing,
  SendOutcome,
} from "../../../src/modules/notifications/channel";
import {
  DRAIN_JOBS,
  DRAIN_SLICE_MS,
  drainChannel,
  planDeliveries,
} from "../../../src/modules/notifications/delivery";
import {
  claimRequest,
  skipWaitingDeliveries,
  stopEmail,
} from "../../../src/modules/notifications/queries";
import { unsubscribe } from "../../../src/modules/notifications/service";
import { unsubscribeToken } from "../../../src/modules/notifications/unsubscribe";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import { insertTestUser, type TestUser } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import {
  drainAll,
  EMAIL_REGISTRY,
  makeDue,
  NOTICE_TYPE,
  noticeParams,
  PROBE_TYPE,
  probeParams,
} from "../../helpers/notifications";

/**
 * The drain reads the person's choices again before a send: a row planned
 * `pending` can outlive the choices it was planned from.
 */

const SECRET = process.env.NOTIFICATIONS_UNSUBSCRIBE_SECRET ?? "";

/** A provider stand-in that records each send and answers it sent. */
function recordingSender(): ChannelSender & { sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    deadlineSeconds: 10,
    async send(delivery) {
      sent.push(delivery.id);
      return { kind: "sent", providerRef: `ref-${sent.length}` };
    },
  };
}

async function notified(person: TestUser, type = PROBE_TYPE): Promise<string> {
  const params = type === NOTICE_TYPE ? noticeParams() : probeParams();
  const [id] = await withTransaction((tx) =>
    notify(type, { to: person.id, params }, tx, EMAIL_REGISTRY),
  );
  if (!id) throw new Error("notify() wrote a row");
  return id;
}

const choose = (
  person: TestUser,
  channel: NotificationChannel,
  enabled: boolean,
  type = PROBE_TYPE,
) =>
  db
    .insert(notificationPreferences)
    .values({ userId: person.id, type, channel, enabled })
    .onConflictDoUpdate({
      target: [
        notificationPreferences.userId,
        notificationPreferences.type,
        notificationPreferences.channel,
      ],
      set: { enabled },
    });

const rowsOf = async (notificationId: string, channel: NotificationChannel) =>
  (
    await db
      .select({ status: notificationDeliveries.status, reason: notificationDeliveries.reason })
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.notificationId, notificationId),
          eq(notificationDeliveries.channel, channel),
        ),
      )
  ).map((row) => ({ ...row }));

const drain = (senders: ChannelSenders) => drainAll({ senders, registry: EMAIL_REGISTRY });

sendsJobs([deliverNotificationJob.name]);

beforeEach(async () => {
  await resetDb();
  await migrateJobs(jobsConnection(), [deliverNotificationJob.name]);
  clearTestUser();
});

describe("a delivery waiting when its person withdraws", () => {
  /** A probe's email planned `pending` for a person who turned it on. */
  async function waitingEmail(email: ChannelSender) {
    const person = await insertTestUser();
    await choose(person, "email", true);
    const id = await notified(person);
    await planDeliveries(id, new Date(), { email }, EMAIL_REGISTRY);
    expect(await rowsOf(id, "email")).toEqual([{ status: "pending", reason: null }]);
    return { person, id };
  }

  // Also the end state of the race where the plan read the choice before the
  // withdrawal committed.
  it("is skipped, never sent, once a one-click unsubscribe turned its type's email off", async () => {
    const email = recordingSender();
    const { person, id } = await waitingEmail(email);
    await unsubscribe(null, unsubscribeToken(person.id, PROBE_TYPE, SECRET), EMAIL_REGISTRY);
    await drain({ email });
    expect(email.sent).toEqual([]);
    expect(await rowsOf(id, "email")).toEqual([{ status: "skipped", reason: "preference" }]);
  });

  it("is skipped, never sent, once its address was stopped", async () => {
    const email = recordingSender();
    const { person, id } = await waitingEmail(email);
    await stopEmail(person.id, person.email);
    await drain({ email });
    expect(email.sent).toEqual([]);
    expect(await rowsOf(id, "email")).toEqual([{ status: "skipped", reason: "address_stopped" }]);
  });

  it("is skipped on push too, each device's row, once the person turned the channel off", async () => {
    const push = recordingSender();
    const person = await insertTestUser();
    await db.insert(devices).values(
      ["fid-1", "fid-2"].map((fid) => ({
        userId: person.id,
        installationId: crypto.randomUUID(),
        fid,
        platform: "android" as const,
      })),
    );
    const id = await notified(person);
    await planDeliveries(id, new Date(), { push }, EMAIL_REGISTRY);
    expect(await rowsOf(id, "push")).toHaveLength(2);
    await choose(person, "push", false);
    await drain({ push });
    expect(push.sent).toEqual([]);
    expect(await rowsOf(id, "push")).toEqual([
      { status: "skipped", reason: "preference" },
      { status: "skipped", reason: "preference" },
    ]);
  });

  it("is still sent on a mandatory channel, whatever choice stands against it", async () => {
    const email = recordingSender();
    const person = await insertTestUser();
    const id = await notified(person, NOTICE_TYPE);
    await planDeliveries(id, new Date(), { email }, EMAIL_REGISTRY);
    await choose(person, "email", false, NOTICE_TYPE);
    await drain({ email });
    expect(email.sent).toHaveLength(1);
    expect(await rowsOf(id, "email")).toEqual([{ status: "sent", reason: null }]);
  });

  it("is still sent for a broadcast's test send, which ignores its admin's choices, but not to a stopped address", async () => {
    const email = recordingSender();
    const admins = [await insertTestUser(), await insertTestUser()];
    const ids: string[] = [];
    for (const admin of admins) {
      await choose(admin, "email", false);
      const [id] = await withTransaction((tx) =>
        notifyInBulk(
          {
            type: PROBE_TYPE,
            to: [admin.id],
            params: probeParams(),
            broadcastId: null,
            channels: ["email"],
            honourChoices: false,
            senders: { email },
          },
          tx,
          new Date(),
          EMAIL_REGISTRY,
        ),
      );
      ids.push(id ?? "");
    }
    await stopEmail(admins[1]?.id ?? "", admins[1]?.email ?? "");
    await drain({ email });
    expect(email.sent).toHaveLength(1);
    expect(await rowsOf(ids[0] ?? "", "email")).toEqual([{ status: "sent", reason: null }]);
    expect(await rowsOf(ids[1] ?? "", "email")).toEqual([
      { status: "skipped", reason: "address_stopped" },
    ]);
  });

  it("is skipped for a broadcast's own row, which honours its person's choices", async () => {
    const email = recordingSender();
    const person = await insertTestUser();
    await choose(person, "email", true);
    const [id] = await withTransaction((tx) =>
      notifyInBulk(
        {
          type: PROBE_TYPE,
          to: [person.id],
          params: probeParams(),
          broadcastId: crypto.randomUUID(),
          channels: ["email"],
          honourChoices: true,
          senders: { email },
        },
        tx,
        new Date(),
        EMAIL_REGISTRY,
      ),
    );
    expect(await rowsOf(id ?? "", "email")).toEqual([{ status: "pending", reason: null }]);
    await choose(person, "email", false);
    await drain({ email });
    expect(email.sent).toEqual([]);
    expect(await rowsOf(id ?? "", "email")).toEqual([{ status: "skipped", reason: "preference" }]);
  });
});

describe("a delivery of a cancelled broadcast", () => {
  /** A broadcast's email for a person of their own, turned on and planned `pending`. */
  async function broadcastEmail(broadcastId: string, email: ChannelSender): Promise<string> {
    const person = await insertTestUser();
    await choose(person, "email", true);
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
    await planDeliveries(row?.id ?? "", new Date(), { email }, EMAIL_REGISTRY);
    return row?.id ?? "";
  }

  /** A batching sender: the cancel commits while its batch is with the provider, which then answers `answer`. */
  function cancelledMidSend(broadcastId: string, answer: SendOutcome) {
    const batches: number[] = [];
    const singles: string[] = [];
    const email: ChannelSender = {
      deadlineSeconds: 10,
      batchLimit: 100,
      async send(delivery) {
        singles.push(delivery.id);
        return { kind: "sent", providerRef: "single" };
      },
      async sendBatch(outgoing) {
        batches.push(outgoing.length);
        await skipWaitingDeliveries(broadcastId);
        return outgoing.map(() => answer);
      },
    };
    return { email, batches, singles };
  }

  it("leased at the cancel, then refused for now, is skipped: no later run sends it", async () => {
    const broadcastId = crypto.randomUUID();
    const { email, batches, singles } = cancelledMidSend(broadcastId, {
      kind: "transient",
      code: "429",
    });
    const ids = [
      await broadcastEmail(broadcastId, email),
      await broadcastEmail(broadcastId, email),
    ];
    await drainAll({ senders: { email }, registry: EMAIL_REGISTRY });
    await makeDue();
    await drainAll({ senders: { email }, registry: EMAIL_REGISTRY });
    expect(batches).toEqual([2]);
    expect(singles).toEqual([]);
    for (const id of ids)
      expect(await rowsOf(id, "email")).toEqual([{ status: "skipped", reason: "cancelled" }]);
  });

  it("leased at the cancel, then sent, stays sent: its send ended as it ended", async () => {
    const broadcastId = crypto.randomUUID();
    const { email } = cancelledMidSend(broadcastId, { kind: "sent", providerRef: "batch" });
    const id = await broadcastEmail(broadcastId, email);
    await drain({ email });
    expect(await rowsOf(id, "email")).toEqual([{ status: "sent", reason: null }]);
  });

  it("leased at the cancel by a drain that died is skipped once its lease lapses", async () => {
    const broadcastId = crypto.randomUUID();
    const email = recordingSender();
    const id = await broadcastEmail(broadcastId, email);
    const leaseUntil = (until: ReturnType<typeof sql>) =>
      db
        .update(notificationDeliveries)
        .set({ leaseUntil: until })
        .where(eq(notificationDeliveries.notificationId, id));
    await leaseUntil(sql`now() + interval '5 minutes'`);
    await skipWaitingDeliveries(broadcastId);
    await leaseUntil(sql`now() - interval '1 second'`);
    await drain({ email });
    expect(email.sent).toEqual([]);
    expect(await rowsOf(id, "email")).toEqual([{ status: "skipped", reason: "cancelled" }]);
  });
});

describe("a channel whose budget is spent", () => {
  it("hands its claim back unsent, and never holds another channel's rows behind its own", async () => {
    const person = await insertTestUser();
    // A request's worth of emails due first, one push of the same priority behind.
    const written = await db
      .insert(notifications)
      .values(
        Array.from({ length: 101 }, () => ({
          userId: person.id,
          type: PROBE_TYPE,
          params: probeParams(),
          inInbox: true,
          plannedAt: new Date(),
        })),
      )
      .returning({ id: notifications.id });
    const [last, ...emails] = written.map((row) => row.id);
    await choose(person, "email", true);
    await db.insert(notificationDeliveries).values([
      ...emails.map((notificationId) => ({
        notificationId,
        channel: "email" as const,
        priority: 3,
        status: "pending" as const,
      })),
      {
        notificationId: last ?? "",
        channel: "push" as const,
        priority: 3,
        status: "pending" as const,
      },
    ]);
    const email = { ...recordingSender(), admit: async () => false };
    const push = recordingSender();
    // A slice of none: each run makes its one request and ends.
    await drainAll({ senders: { email, push }, registry: EMAIL_REGISTRY, sliceMs: 0 });
    expect(email.sent).toEqual([]);
    expect(push.sent).toHaveLength(1);
    expect(await rowsOf(last ?? "", "push")).toEqual([{ status: "sent", reason: null }]);
    // The emails wait as they were, unleased, their attempts uncounted.
    const waiting = await db
      .select({ attempts: notificationDeliveries.attempts })
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.channel, "email"),
          eq(notificationDeliveries.status, "pending"),
          isNull(notificationDeliveries.leaseUntil),
        ),
      );
    expect(waiting).toHaveLength(100);
    expect(waiting.every((row) => row.attempts === 0)).toBe(true);
  });
});

describe("the provider's id of a send", () => {
  // Each webhook event looks its delivery up inside its transaction, in a
  // table kept ninety days.
  it("is indexed where a delivery holds one, so an event's lookup scans no table", async () => {
    const indexes = rawRows<{ indexdef: string }>(
      await db.execute(
        sql`select indexdef from pg_indexes where tablename = 'notification_deliveries'`,
      ),
    ).map((row) => row.indexdef);
    expect(
      indexes.filter((definition) =>
        /\(provider_ref\) WHERE \(provider_ref IS NOT NULL\)/.test(definition),
      ),
    ).toHaveLength(1);
  });
});

/** The wake jobs of `channel`'s drain, by key and state. */
const drainWakes = async (channel: "email" | "push") =>
  rawRows<{ key: string; state: string; startAfter: number }>(
    await db.execute(
      sql`select singleton_key as key, state, (extract(epoch from start_after) * 1000)::float8 as "startAfter" from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${DRAIN_JOBS[channel].name} order by singleton_key`,
    ),
  );

/** A slot's key, woken now, rather than a deferred second's (`@…`). */
const isSlot = (key: string) => !key.startsWith("@");

const forgetWakes = () =>
  db.execute(
    sql`delete from ${sql.identifier(JOBS_SCHEMA)}.job where name in (${DRAIN_JOBS.email.name}, ${DRAIN_JOBS.push.name})`,
  );

/** The email deliveries, as the drain left them. */
const emailRows = () =>
  db
    .select({
      id: notificationDeliveries.id,
      status: notificationDeliveries.status,
      reason: notificationDeliveries.reason,
      attempts: notificationDeliveries.attempts,
      leaseUntil: notificationDeliveries.leaseUntil,
      dueAt: notificationDeliveries.dueAt,
    })
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.channel, "email"));

/** How many email deliveries a drain holds now, by the database's clock. */
const leasedNow = async () =>
  rawRows<{ n: number }>(
    await db.execute(
      sql`select count(*)::int as n from notification_deliveries where channel = 'email' and lease_until > now()`,
    ),
  )[0]?.n ?? 0;

/** `count` people's emails of one broadcast, turned on and planned `pending`. */
async function broadcastEmails(
  count: number,
  email: ChannelSender,
  broadcastId = crypto.randomUUID(),
) {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const person = await insertTestUser();
    await choose(person, "email", true);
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
    await planDeliveries(row?.id ?? "", new Date(), { email }, EMAIL_REGISTRY);
    ids.push(row?.id ?? "");
  }
  return { broadcastId, ids };
}

/** `count` people's transactional emails, each a request of its own. */
async function transactionalEmails(count: number, email: ChannelSender) {
  for (let i = 0; i < count; i += 1) {
    const person = await insertTestUser();
    await choose(person, "email", true);
    await planDeliveries(await notified(person), new Date(), { email }, EMAIL_REGISTRY);
  }
}

/** A batching sender: it records each batch's size and each single, and answers `answer` to a batch. */
function batchingSender(
  answer: (outgoing: readonly Outgoing[]) => Promise<SendOutcome[]> | SendOutcome[],
) {
  const batches: number[] = [];
  const singles: string[] = [];
  const email: ChannelSender = {
    deadlineSeconds: 10,
    batchLimit: 100,
    async send(delivery) {
      singles.push(delivery.id);
      return { kind: "sent", providerRef: `single-${singles.length}` };
    },
    async sendBatch(outgoing) {
      batches.push(outgoing.length);
      return answer(outgoing);
    },
  };
  return { email, batches, singles };
}

describe("the drain's wake", () => {
  it("is sent once the plan commits: a drain that ran and found nothing before the commit leaves no row behind", async () => {
    const email = recordingSender();
    const person = await insertTestUser();
    await choose(person, "email", true);
    const id = await notified(person);
    // A wake already queued for every slot of the channel.
    await wake(DRAIN_JOBS.email);
    await withTransaction(async () => {
      await planDeliveries(id, new Date(), { email }, EMAIL_REGISTRY);
      // Meanwhile the queued drains run, find no row yet, and complete.
      await db.execute(
        sql`update ${sql.identifier(JOBS_SCHEMA)}.job set state = 'completed', completed_on = now() where name = ${DRAIN_JOBS.email.name} and state = 'created'`,
      );
    });
    // A wake inserted inside the transaction would have been dropped against
    // the queued jobs, leaving none to drain the row.
    expect((await drainWakes("email")).filter(({ state }) => state === "created")).not.toEqual([]);
  });

  it("is sent once a batch of a broadcast's plans commits, one wake a slot", async () => {
    const email = recordingSender();
    await forgetWakes();
    const people = [await insertTestUser(), await insertTestUser()];
    await withTransaction((tx) =>
      notifyInBulk(
        {
          type: PROBE_TYPE,
          to: people.map((person) => person.id),
          params: probeParams(),
          broadcastId: crypto.randomUUID(),
          channels: ["email"],
          honourChoices: false,
          senders: { email },
        },
        tx,
        new Date(),
        EMAIL_REGISTRY,
      ),
    );
    expect((await drainWakes("email")).map(({ key }) => key)).toEqual(["0", "1", "2", "3"]);
  });

  it("deferred to a retry's due second, never before it", async () => {
    const email = {
      ...recordingSender(),
      send: async () => ({ kind: "transient", code: "503" }) as const,
    };
    await transactionalEmails(1, email);
    await forgetWakes();
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    const [row] = await emailRows();
    const key = `@${Math.ceil((row?.dueAt.getTime() ?? 0) / SECOND)}`;
    const deferred = (await drainWakes("email")).find((wake) => wake.key === key);
    expect(deferred?.startAfter).toBeGreaterThanOrEqual(row?.dueAt.getTime() ?? 0);
  });
});

describe("the drain on the worker", () => {
  let worker: Worker | null = null;
  const startDrains = async () => {
    worker = startWorker({
      connection: jobsConnection(),
      db,
      entries: await journalEntries(new URL("../../../drizzle", import.meta.url).pathname),
      jobs: [],
      wakes: wakeJobs(),
      port: 0,
      allowForeignHistory: false,
      pollingIntervalSeconds: 0.5,
    });
    await worker.started;
  };
  afterEach(async () => {
    await worker?.stop(1_000);
    worker = null;
  });

  // The worker's senders know no probe, so "drained" means "no longer
  // pending", whatever it settled.
  const drained = async () => (await emailRows()).every(({ status }) => status !== "pending");

  it("drains rows no write woke at its boot", async () => {
    await transactionalEmails(2, recordingSender());
    await forgetWakes();
    await startDrains();
    await until("the rows drained", drained);
  });

  it("drains a row planned while it runs, woken by the plan's commit", async () => {
    await startDrains();
    await transactionalEmails(1, recordingSender());
    await until("the row drained", drained);
  });

  it("drains a row due in a moment at its due second, its wake rounded up", async () => {
    await startDrains();
    await until("the boot's drains to end", async () =>
      (await drainWakes("email")).every(({ state }) => state === "completed"),
    );
    await transactionalEmails(1, recordingSender());
    await forgetWakes();
    // Due nine tenths into a second: a wake rounded down would come before it.
    const [row] = await db
      .update(notificationDeliveries)
      .set({ dueAt: sql`date_trunc('second', now()) + interval '1.9 seconds'` })
      .where(eq(notificationDeliveries.channel, "email"))
      .returning({ dueAt: notificationDeliveries.dueAt });
    await wake(DRAIN_JOBS.email, row?.dueAt);
    await until("the row drained", drained);
  });
});

describe("a deploy during a drain", () => {
  it("stops it between two requests: what it had not claimed waits, unleased, for the next worker", async () => {
    const stopping = new AbortController();
    const { email, batches } = batchingSender((outgoing) => {
      // The worker begins to stop while this request is on the wire.
      stopping.abort();
      return outgoing.map(() => ({ kind: "sent", providerRef: "batch" }));
    });
    // Three broadcasts, three requests.
    for (let i = 0; i < 3; i += 1) await broadcastEmails(1, email);
    await forgetWakes();
    await runAsJob(
      DRAIN_JOBS.email.name,
      () => drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY }),
      null,
      null,
      stopping.signal,
    );
    expect(batches).toEqual([1]);
    const rows = await emailRows();
    expect(rows.filter(({ status }) => status === "sent")).toHaveLength(1);
    expect(
      rows
        .filter(({ status }) => status === "pending")
        .map(({ attempts, leaseUntil }) => ({ attempts, leaseUntil })),
    ).toEqual([
      { attempts: 0, leaseUntil: null },
      { attempts: 0, leaseUntil: null },
    ]);
    // Its slots woken again, for the worker that comes next.
    expect((await drainWakes("email")).map(({ key }) => key).filter(isSlot)).toEqual([
      "0",
      "1",
      "2",
      "3",
    ]);
  });

  it("stops a claim's concurrent sends at the stop, those not started handed back", async () => {
    const stopping = new AbortController();
    const sent: string[] = [];
    const push: ChannelSender = {
      deadlineSeconds: 10,
      concurrent: { claim: 3, atOnce: 1 },
      async send(delivery) {
        stopping.abort();
        sent.push(delivery.id);
        return { kind: "sent" };
      },
    };
    const person = await insertTestUser();
    await db.insert(devices).values(
      ["fid-1", "fid-2", "fid-3"].map((fid) => ({
        userId: person.id,
        installationId: crypto.randomUUID(),
        fid,
        platform: "android" as const,
      })),
    );
    await planDeliveries(await notified(person), new Date(), { push }, EMAIL_REGISTRY);
    await runAsJob(
      DRAIN_JOBS.push.name,
      () => drainChannel("push", { senders: { push }, registry: EMAIL_REGISTRY }),
      null,
      null,
      stopping.signal,
    );
    expect(sent).toHaveLength(1);
    const rows = await db
      .select({ status: notificationDeliveries.status, attempts: notificationDeliveries.attempts })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.channel, "push"));
    expect(
      rows.filter(({ status }) => status === "pending").map(({ attempts }) => attempts),
    ).toEqual([0, 0]);
  });

  it("ends a slice within the worker's stop grace", () => {
    expect(DRAIN_SLICE_MS).toBeLessThan(WORKER_STOP.attemptsMs);
  });
});

describe("a batch refused for good as a whole", () => {
  it("leaves each row to a claim of its own, so no row is sent under another's lease", async () => {
    const leasedAtSend: number[] = [];
    const { email, batches, singles } = batchingSender((outgoing) =>
      outgoing.map(() => ({ kind: "failed", code: "validation_error" })),
    );
    const send = email.send.bind(email);
    email.send = async (delivery, message, recipient) => {
      leasedAtSend.push(await leasedNow());
      return send(delivery, message, recipient);
    };
    await broadcastEmails(3, email);
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect(batches).toEqual([3]);
    expect(singles).toHaveLength(3);
    // The fallback sent each under the batch's one lease: three rows held at each send.
    expect(leasedAtSend).toEqual([1, 1, 1]);
    expect((await emailRows()).map(({ status }) => status)).toEqual(["sent", "sent", "sent"]);
  });
});

describe("a send its lease could not cover", () => {
  it("is never started: its rows are handed back, their attempts uncounted", async () => {
    const email = recordingSender();
    await transactionalEmails(2, email);
    // A lease shorter than a send and its one more ask.
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY, leaseSeconds: 15 });
    expect(email.sent).toEqual([]);
    expect(
      (await emailRows()).map(({ status, attempts, leaseUntil }) => ({
        status,
        attempts,
        leaseUntil,
      })),
    ).toEqual([
      { status: "pending", attempts: 0, leaseUntil: null },
      { status: "pending", attempts: 0, leaseUntil: null },
    ]);
  });
});

describe("a 429 from the provider", () => {
  const throttled: SendOutcome = {
    kind: "transient",
    code: "resend_rate_limit_exceeded",
    retryAfterMs: 2_000,
    throttled: true,
  };

  it("hands the request back with no attempt counted, pauses the shared budget, and wakes the channel at its Retry-After alone", async () => {
    const budget = { perSecond: 10, authPerSecond: 1 };
    let answer: SendOutcome = throttled;
    const { email, batches } = batchingSender((outgoing) => outgoing.map(() => answer));
    email.pause = (ms) => pauseDrain(ms, budget);
    await broadcastEmails(3, email);
    await forgetWakes();
    const before = new Date();
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect(batches).toEqual([3]);
    const rows = await emailRows();
    for (const row of rows) {
      expect(row).toMatchObject({ status: "pending", attempts: 0, leaseUntil: null });
      expect(row.dueAt.getTime()).toBeGreaterThanOrEqual(before.getTime() + 2_000);
    }
    // Every drain, on every replica, finds the budget spent until then.
    expect(await spendShared(budget)).toBe(false);
    // No slot wake: one at the Retry-After, rounded up, and the claim's at its lease's end.
    const due = Math.max(...rows.map(({ dueAt }) => dueAt.getTime()));
    const keys = (await drainWakes("email")).map(({ key }) => key);
    expect(keys.filter(isSlot)).toEqual([]);
    expect(keys).toContain(`@${Math.ceil(due / SECOND)}`);
    // Then sent as the one batch it was, each row on its first attempt.
    answer = { kind: "sent", providerRef: "batch" };
    await makeDue();
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect(batches).toEqual([3, 3]);
    expect((await emailRows()).map(({ status, attempts }) => ({ status, attempts }))).toEqual([
      { status: "sent", attempts: 1 },
      { status: "sent", attempts: 1 },
      { status: "sent", attempts: 1 },
    ]);
  });

  it("asked again after a batch went unanswered, settles its rows with their attempt counted: the first may have gone", async () => {
    const budget = { perSecond: 10, authPerSecond: 1 };
    const answers: SendOutcome[] = [
      { kind: "transient", code: "timeout", unanswered: true },
      throttled,
    ];
    const { email, batches, singles } = batchingSender((outgoing) => {
      const answer = answers.shift() ?? { kind: "sent", providerRef: "batch" };
      return outgoing.map(() => answer);
    });
    email.pause = (ms) => pauseDrain(ms, budget);
    await broadcastEmails(3, email);
    const before = new Date();
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect(batches).toEqual([3, 3]);
    for (const row of await emailRows()) {
      expect(row).toMatchObject({ status: "pending", attempts: 1, leaseUntil: null });
      expect(row.dueAt.getTime()).toBeGreaterThanOrEqual(before.getTime() + 2_000);
    }
    expect(await spendShared(budget)).toBe(false);
    // Then each sent alone, under its own key, never re-batched under a new one.
    await makeDue();
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect(batches).toEqual([3, 3]);
    expect(singles).toHaveLength(3);
  });

  it("on a single send, ends the run: the requests behind it are not tried", async () => {
    const email = { ...recordingSender() };
    const sent: string[] = [];
    email.send = async (delivery) => {
      sent.push(delivery.id);
      return throttled;
    };
    await transactionalEmails(3, email);
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect(sent).toHaveLength(1);
    expect((await emailRows()).map(({ attempts }) => attempts)).toEqual([0, 0, 0]);
  });
});

describe("a cancel racing a request", () => {
  it("committed while the request waited for its budget, is honoured: its rows are skipped, never sent", async () => {
    let cancelled = false;
    let broadcastId = "";
    const { email, batches } = batchingSender((outgoing) =>
      outgoing.map(() => ({ kind: "sent", providerRef: "batch" })),
    );
    email.admit = async () => {
      if (!cancelled) {
        cancelled = true;
        await skipWaitingDeliveries(broadcastId);
      }
      return true;
    };
    broadcastId = (await broadcastEmails(2, email)).broadcastId;
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect(batches).toEqual([]);
    expect((await emailRows()).map(({ status, reason }) => ({ status, reason }))).toEqual([
      { status: "skipped", reason: "cancelled" },
      { status: "skipped", reason: "cancelled" },
    ]);
  });

  it("committed while its batch was with a provider that answered 429, skips its rows as they are handed back", async () => {
    let broadcastId = "";
    const { email } = batchingSender(async (outgoing) => {
      await skipWaitingDeliveries(broadcastId);
      return outgoing.map(() => ({
        kind: "transient",
        code: "resend_rate_limit_exceeded",
        throttled: true,
      }));
    });
    broadcastId = (await broadcastEmails(2, email)).broadcastId;
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect((await emailRows()).map(({ status, reason }) => ({ status, reason }))).toEqual([
      { status: "skipped", reason: "cancelled" },
      { status: "skipped", reason: "cancelled" },
    ]);
  });
});

describe("drains side by side", () => {
  it("never send a row twice, and never past a batch's bound", async () => {
    const sent: string[] = [];
    const { email, batches } = batchingSender((outgoing) => {
      sent.push(...outgoing.map(({ delivery }) => delivery.id));
      return outgoing.map(() => ({ kind: "sent", providerRef: "batch" }));
    });
    // Batches of ten, so two and a half batches need few rows.
    email.batchLimit = 10;
    await broadcastEmails(25, email);
    await Promise.all(
      [1, 2, 3].map(() => drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY })),
    );
    expect(sent).toHaveLength(25);
    expect(new Set(sent).size).toBe(25);
    // Side by side, a batch is not guaranteed full: each claim takes its head, then the batch's
    // unlocked rows (`claimRequest`, `skip locked`), so two drains claiming at once split the rows
    // either takes first (a run under load saw [1, 4, 10, 10]). What holds: no batch past its bound,
    // none empty, and as few as the rows allow. A lone drain fills each batch (the next test).
    expect(batches.every((size) => size >= 1 && size <= 10)).toBe(true);
    expect(batches.reduce((sum, size) => sum + size, 0)).toBe(25);
    expect(batches.length).toBeGreaterThanOrEqual(3);
  });

  it("a lone drain fills each batch", async () => {
    const { email, batches } = batchingSender((outgoing) =>
      outgoing.map(() => ({ kind: "sent", providerRef: "batch" })),
    );
    email.batchLimit = 10;
    await broadcastEmails(25, email);
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect(batches).toEqual([10, 10, 5]);
  });

  it("send a burst of transactional emails one request each, none claimed twice", async () => {
    const email = recordingSender();
    await transactionalEmails(12, email);
    await Promise.all(
      [1, 2, 3].map(() => drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY })),
    );
    expect(email.sent).toHaveLength(12);
    expect(new Set(email.sent).size).toBe(12);
  });
});

describe("the drain's clock", () => {
  afterEach(() => setSystemTime());

  it("is the database's: a row is claimed when it is due by it, and a retry's wait counted from it", async () => {
    const email = {
      ...recordingSender(),
      send: async () => ({ kind: "transient", code: "503" }) as const,
    };
    await transactionalEmails(1, email);
    await db
      .update(notificationDeliveries)
      .set({ dueAt: sql`now() + interval '30 minutes'` })
      .where(eq(notificationDeliveries.channel, "email"));
    // The process's clock an hour ahead of the database's.
    setSystemTime(new Date(Date.now() + 60 * 60_000));
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect((await emailRows())[0]).toMatchObject({ status: "pending", attempts: 0 });

    await makeDue();
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    const waited = rawRows<{ ok: boolean }>(
      await db.execute(
        sql`select bool_and(due_at between now() + interval '29 seconds' and now() + interval '31 seconds') as ok from notification_deliveries where channel = 'email'`,
      ),
    );
    expect(waited).toEqual([{ ok: true }]);
  });
});

describe("a request a drain claimed and never settled", () => {
  /** A drain that dies once its claim committed, before its send: its budget's ask throws. */
  const dying = (email: ChannelSender): ChannelSender => ({
    ...email,
    admit: async () => {
      throw new Error("the process died");
    },
  });

  it("wakes the channel, from its claim, at the second its lease has lapsed by", async () => {
    const { email } = batchingSender((outgoing) =>
      outgoing.map(() => ({ kind: "sent", providerRef: "batch" })),
    );
    await broadcastEmails(2, email);
    await forgetWakes();
    await expect(
      drainChannel("email", { senders: { email: dying(email) }, registry: EMAIL_REGISTRY }),
    ).rejects.toThrow("the process died");
    const [lapse] = rawRows<{ second: number }>(
      await db.execute(
        sql`select distinct ceil(extract(epoch from lease_until))::float8 as second from notification_deliveries where channel = 'email'`,
      ),
    );
    if (!lapse) throw new Error("the rows are leased");
    const wakes = await drainWakes("email");
    expect(wakes.map(({ key }) => key)).toEqual([`@${lapse.second}`]);
    expect(wakes[0]?.startAfter).toBe(lapse.second * SECOND);
  });

  it("goes again once its lease lapsed, at least once: a batch row by row, each under its own key", async () => {
    const { email, batches, singles } = batchingSender((outgoing) =>
      outgoing.map(() => ({ kind: "sent", providerRef: "batch" })),
    );
    await broadcastEmails(3, email);
    // A drain claimed the batch, sent it, and died before its settle.
    const died = await withTransaction((tx) =>
      claimRequest("email", { batch: 100, claim: 1 }, 300, tx),
    );
    if (!died?.batch) throw new Error("the drain claimed the batch");
    await db
      .update(notificationDeliveries)
      .set({ leaseUntil: sql`${notificationDeliveries.leaseUntil} - interval '10 minutes'` })
      .where(eq(notificationDeliveries.channel, "email"));
    await drainChannel("email", { senders: { email }, registry: EMAIL_REGISTRY });
    expect(batches).toEqual([]);
    expect([...singles].sort()).toEqual(died.rows.map(({ id }) => id).sort());
    expect((await emailRows()).map(({ status, attempts }) => ({ status, attempts }))).toEqual([
      { status: "sent", attempts: 2 },
      { status: "sent", attempts: 2 },
      { status: "sent", attempts: 2 },
    ]);
  });
});
