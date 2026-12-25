import { beforeEach, describe, expect, it } from "bun:test";
import { LIMITS } from "@app/types";
import { eq, type SQL, sql } from "drizzle-orm";
import {
  aiProposals,
  aiReservations,
  auditLog,
  devices,
  idempotencyKey,
  invitation,
  notificationEmailEvents,
  notifications as notificationRows,
  organization,
  session,
  throttle,
  throttleBucket,
  verification,
} from "../../../src/db/schema";
import { cleanupTasks, runTasks } from "../../../src/jobs/cleanup-tasks";
import { organizationsMaintenance } from "../../../src/modules/organizations/maintenance";
import { cleanupShares } from "../../helpers/cleanup";
import { db, resetDb, whileLocked } from "../../helpers/db";
import { insertTestOrganization, insertTestUser } from "../../helpers/factories";

const SHARES = await cleanupShares();

/** postgres-js throws on an untyped `Date` parameter, so a statement that binds one fails here. */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe("db:cleanup", () => {
  const now = new Date("2026-06-01T12:00:00Z");

  beforeEach(resetDb);

  async function seed() {
    const user = await insertTestUser();
    const org = await insertTestOrganization(user.id);
    await db.insert(session).values([
      { userId: user.id, token: "stale", expiresAt: new Date(now.getTime() - HOUR) },
      { userId: user.id, token: "live", expiresAt: new Date(now.getTime() + HOUR) },
    ]);
    await db.insert(verification).values([
      { identifier: "stale", value: "x", expiresAt: new Date(now.getTime() - HOUR) },
      { identifier: "live", value: "x", expiresAt: new Date(now.getTime() + HOUR) },
    ]);
    // Times are written by the database's clock, as the product does.
    await db.insert(notificationRows).values([
      {
        userId: user.id,
        type: "item_archived",
        params: {},
        inInbox: true,
        createdAt: sql`now() - make_interval(days => ${LIMITS.notificationRetentionDays + 1})`,
        dedupeKey: "old",
      },
      { userId: user.id, type: "item_archived", params: {}, inInbox: true, dedupeKey: "recent" },
    ]);
    await db.insert(notificationEmailEvents).values([
      {
        id: "msg_old",
        type: "delivered",
        receivedAt: sql`now() - make_interval(days => ${LIMITS.notificationRetentionDays + 1})`,
      },
      { id: "msg_recent", type: "delivered" },
    ]);
    // One device older than FCM keeps an address, and one seen since.
    await db.insert(devices).values([
      {
        userId: user.id,
        installationId: crypto.randomUUID(),
        fid: "stale",
        platform: "android",
        lastSeenAt: sql`now() - make_interval(days => ${LIMITS.deviceStaleDays + 1})`,
      },
      {
        userId: user.id,
        installationId: crypto.randomUUID(),
        fid: "seen",
        platform: "android",
        lastSeenAt: sql`now() - make_interval(days => ${LIMITS.deviceStaleDays - 1})`,
      },
    ]);
    await db.insert(throttle).values([
      { key: "old", count: 1, windowStart: sql`now() - interval '2 days'` },
      { key: "recent", count: 1, windowStart: sql`now() - interval '1 hour'` },
    ]);
    // A missing bucket is a full one: a bucket untouched a day goes, nothing lost.
    await db.insert(throttleBucket).values([
      { key: "old", tokens: 1, refilledAt: sql`now() - interval '2 days'` },
      { key: "recent", tokens: 1, refilledAt: sql`now() - interval '1 hour'` },
    ]);
    await db.insert(invitation).values([
      {
        organizationId: org.id,
        email: "past@test.dev",
        role: "editor",
        status: "pending",
        inviterId: user.id,
        expiresAt: new Date(now.getTime() - HOUR),
      },
      {
        organizationId: org.id,
        email: "future@test.dev",
        role: "editor",
        status: "pending",
        inviterId: user.id,
        expiresAt: new Date(now.getTime() + HOUR),
      },
      {
        organizationId: org.id,
        email: "settled-long@test.dev",
        role: "editor",
        status: "accepted",
        inviterId: user.id,
        expiresAt: new Date(now.getTime() - (LIMITS.invitationRetentionDays + 1) * DAY),
      },
      {
        organizationId: org.id,
        email: "settled-recently@test.dev",
        role: "editor",
        status: "accepted",
        inviterId: user.id,
        expiresAt: new Date(now.getTime() - (LIMITS.invitationRetentionDays - 1) * DAY),
      },
    ]);
    const key = (key: string, expiresAt: SQL) => ({
      organizationId: org.id,
      userId: user.id,
      operation: "POST /api/v1/probe",
      key,
      fingerprint: "f",
      status: 201,
      response: {},
      expiresAt,
    });
    await db
      .insert(idempotencyKey)
      .values([
        key("past", sql`now() - interval '1 hour'`),
        key("live", sql`now() + interval '1 hour'`),
      ]);
    const reservation = (idempotencyKey: string, expiresAt: SQL) => ({
      organizationId: org.id,
      task: "probe.extract",
      capability: "structured" as const,
      vendor: "dev" as const,
      policyVersion: 1,
      promptVersion: 1,
      unit: "tokens" as const,
      currency: "USD",
      idempotencyKey,
      amountMicros: 0,
      expiresAt,
    });
    await db
      .insert(aiReservations)
      .values([
        reservation("past", sql`now() - interval '1 hour'`),
        reservation("live", sql`now() + interval '1 hour'`),
      ]);
    // A probe's, kept past its days, and one whose subject is gone.
    const proposal = (subjectType: string, createdAt: SQL) => ({
      organizationId: org.id,
      task: "probe.extract",
      subjectType,
      subjectId: crypto.randomUUID(),
      createdAt,
    });
    await db
      .insert(aiProposals)
      .values([
        proposal(
          "probe",
          sql`now() - interval '${sql.raw(String(LIMITS.aiProposalKeptDays + 1))} days'`,
        ),
        proposal("probe", sql`now() - interval '1 day'`),
      ]);
    for (const share of SHARES) await share.seed(org);
    await db.insert(organization).values([
      { name: "abandoned", slug: "abandoned", createdAt: new Date(now.getTime() - 2 * HOUR) },
      { name: "creating", slug: "creating", createdAt: new Date(now.getTime() - HOUR / 6) },
    ]);
    return { user, org };
  }

  it("removes what is expired and spares what is not", async () => {
    // The survivors are the point: a task that lost its `where` still removes what expired.
    await seed();
    const { counts, failures } = await runTasks(cleanupTasks(now, 365));

    expect(failures).toEqual([]);
    const modules = SHARES.flatMap((share) => share.counts);
    expect(counts.filter((count) => !modules.includes(count))).toEqual([
      "1 sessions",
      "1 verifications",
      // No guest's account in the seed (`deletion.test.ts` sweeps them).
      "0 abandoned guests",
      "1 throttles",
      "1 throttle buckets",
      "0 audit entries",
      "1 invitations expired",
      "1 invitations deleted",
      "1 member-less organizations deleted",
      "1 idempotency keys",
      "1 abandoned AI actions recorded",
      "0 settled AI runs deleted",
      "1 expired AI proposals deleted",
      "0 exports past their 24 hours",
      "0 boards' images no object names",
      "0 what the screens' files load",
      "0 the screens' clips never looked for",
      // No store configured in the suite: the sweep lists nothing.
      "0 objects no row names deleted",
      "0 uploads in parts never finished abandoned",
      "0 statistics' daily counts",
      "0 persons' days of activity",
      // No broadcast in the seed, so nothing is frozen.
      "0 broadcast totals frozen",
      "1 notifications",
      "1 notification email events",
      "1 devices",
      "0 threads whose element was never looked for",
    ]);
    expect(counts.filter((count) => modules.includes(count)).sort()).toEqual([...modules].sort());

    // Left without members a while ago: deleted. The one being created, and
    // the one with members, stay.
    const organizations = await db
      .select({ name: organization.name, deletedAt: organization.deletedAt })
      .from(organization);
    expect(organizations.filter((row) => row.deletedAt !== null).map((row) => row.name)).toEqual([
      "abandoned",
    ]);
    expect(organizations).toHaveLength(3);

    expect((await db.select().from(session)).map((row) => row.token)).toEqual(["live"]);
    expect((await db.select().from(notificationRows)).map((row) => row.dedupeKey)).toEqual([
      "recent",
    ]);
    expect((await db.select().from(notificationEmailEvents)).map((row) => row.id)).toEqual([
      "msg_recent",
    ]);
    expect((await db.select().from(devices)).map((row) => row.fid)).toEqual(["seen"]);
    expect((await db.select().from(verification)).map((row) => row.identifier)).toEqual(["live"]);
    expect((await db.select().from(throttle)).map((row) => row.key)).toEqual(["recent"]);
    expect((await db.select().from(throttleBucket)).map((row) => row.key)).toEqual(["recent"]);
    expect((await db.select().from(idempotencyKey)).map((row) => row.key)).toEqual(["live"]);
    expect((await db.select().from(aiReservations)).map((row) => row.idempotencyKey)).toEqual([
      "live",
    ]);
    for (const share of SHARES) await share.spared();

    const invitations = await db.select().from(invitation);
    expect(invitations.find((row) => row.email === "past@test.dev")?.status).toBe("expired");
    expect(invitations.find((row) => row.email === "future@test.dev")?.status).toBe("pending");
    // Settled past its retention: gone. Settled within it, or still pending: kept.
    expect(invitations.map((row) => row.email).sort()).toEqual([
      "future@test.dev",
      "past@test.dev",
      "settled-recently@test.dev",
    ]);
  });

  /** So a job host whose clock runs ahead purges nothing still live. */
  it("judges a time the database wrote by the database's clock, whatever the job's now", async () => {
    const user = await insertTestUser();
    const org = await insertTestOrganization(user.id);
    await db.insert(throttle).values({ key: "recent", count: 1, windowStart: sql`now()` });
    await db.insert(idempotencyKey).values({
      organizationId: org.id,
      userId: user.id,
      operation: "POST /api/v1/probe",
      key: "live",
      fingerprint: "f",
      status: 201,
      response: {},
      expiresAt: sql`now() + interval '1 hour'`,
    });
    await db.insert(auditLog).values({
      organizationId: org.id,
      action: "member.invitation_expired",
      actorKind: "job",
      actorJob: "cleanup",
      targetType: "invitation",
      targetId: crypto.randomUUID(),
      metadata: { email: "kept@test.dev" },
    });

    const ahead = new Date(Date.now() + 400 * DAY);
    const { failures } = await runTasks(cleanupTasks(ahead, 365));

    expect(failures).toEqual([]);
    expect(await db.select().from(throttle)).toHaveLength(1);
    expect(await db.select().from(idempotencyKey)).toHaveLength(1);
    expect(await db.select().from(auditLog)).toHaveLength(1);
  });

  it("records each invitation it expires in its organization's log, as the cleanup job", async () => {
    const { org } = await seed();
    await runTasks(cleanupTasks(now, 365));

    const past = (await db.select().from(invitation)).find((row) => row.email === "past@test.dev");
    const entries = await db.select().from(auditLog);
    expect(
      entries.map((row) => ({
        organizationId: row.organizationId,
        action: row.action,
        actorKind: row.actorKind,
        actorJob: row.actorJob,
        actorId: row.actorId,
        targetId: row.targetId,
        metadata: row.metadata,
      })),
    ).toEqual([
      {
        organizationId: org.id,
        action: "member.invitation_expired",
        actorKind: "job",
        actorJob: "cleanup",
        actorId: null,
        targetId: past?.id ?? "",
        metadata: { email: "past@test.dev" },
      },
    ]);
  });

  it("drains a backlog larger than one batch", async () => {
    // A batch of 3 against 7 rows, so the loop runs three times. A backlog
    // smaller than one batch would pass with an unconditional `break`.
    const user = await insertTestUser();
    await db.insert(session).values(
      Array.from({ length: 7 }, (_, i) => ({
        userId: user.id,
        token: `stale-${i}`,
        expiresAt: new Date(now.getTime() - HOUR),
      })),
    );
    await db
      .insert(session)
      .values({ userId: user.id, token: "live", expiresAt: new Date(now.getTime() + HOUR) });

    const [sessions] = cleanupTasks(now, 365, 3);
    expect(await sessions?.run()).toBe(7);
    expect(await db.select().from(session)).toHaveLength(1);
  });

  it("keeps going when a task fails, and names the one that did", async () => {
    // The runner awaits each task and collects failures; under `Promise.all`
    // the first rejection would discard the other tasks' results.
    await seed();
    const tasks = cleanupTasks(now, 365);
    const broken = {
      label: "broken",
      run: async () => {
        throw new Error('relation "nope" does not exist');
      },
    };

    const { counts, failures } = await runTasks([broken, ...tasks]);

    expect(failures).toHaveLength(1);
    expect(failures[0]?.label).toBe("broken");
    expect(counts).toHaveLength(tasks.length);
    expect(await db.select().from(session).where(eq(session.token, "stale"))).toHaveLength(0);
  });
});

describe("two cleanup runs at once", () => {
  const now = new Date("2026-06-01T12:00:00Z");

  beforeEach(resetDb);

  it("expire an invitation, and record it, once", async () => {
    const user = await insertTestUser();
    const org = await insertTestOrganization(user.id);
    const [past] = await db
      .insert(invitation)
      .values({
        organizationId: org.id,
        email: "past@test.dev",
        role: "editor",
        status: "pending",
        inviterId: user.id,
        expiresAt: new Date(now.getTime() - HOUR),
      })
      .returning({ id: invitation.id });

    // The other run holds the row between its update and its commit; this one skips it without waiting.
    const [task] = organizationsMaintenance(now);
    const run = await whileLocked(
      (tx) => tx`update invitation set status = 'expired' where id = ${past?.id ?? ""}`,
      () => (task as { run: () => Promise<number> }).run(),
      { waiters: 0 },
    );

    expect(run).toBe(0);
    expect(
      await db.select().from(auditLog).where(eq(auditLog.action, "member.invitation_expired")),
    ).toHaveLength(0);
  });
});
