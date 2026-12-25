import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { type Peer, startPeer } from "@app/testing/peer";
import type { ApiResponse } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { and, asc, eq, isNull, like, notInArray, sql } from "drizzle-orm";
import { env } from "../../../../src/config/env";
import { startJobSender, stopJobSender } from "../../../../src/db/jobs";
import { rawRows } from "../../../../src/db/returning";
import {
  account,
  auditLog,
  invitation,
  member,
  organization,
  session,
  statsActivityDays,
  user,
  verification,
} from "../../../../src/db/schema";
import { JOBS_SCHEMA, migrateJobs } from "../../../../src/integrations/pg-boss";
import { startAnalytics, stopAnalytics } from "../../../../src/integrations/posthog";
import { runTasks } from "../../../../src/jobs/cleanup-tasks";
import { analyticsErasureJob } from "../../../../src/modules/auth";
import { authMaintenance } from "../../../../src/modules/auth/maintenance";
import { purgeDeletedOrganizations } from "../../../../src/modules/organizations";
import { todayIn } from "../../../../src/modules/stats/queries";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, jobsConnection, resetDb, whileLocked } from "../../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestOrganization,
  insertTestUser,
} from "../../../helpers/factories";
import { runJobForTest } from "../../../helpers/jobs";
import { platformEventsDuring } from "../../../helpers/logs";
import { RealAuthClient, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/**
 * Both deletion paths, the person's emailed link and an operator's
 * `/admin/remove-user`, reach `databaseHooks.user.delete.before`, which
 * decides what happens to the organizations.
 */
const app = createTestApp();

type Path = "own" | "operator";

/** An operator signed in: `ADMIN_EMAILS` in `apps/api/.env.test`. */
async function signedInOperator(): Promise<RealAuthClient> {
  const operator = new RealAuthClient(app);
  await operator.signIn("operator@example.test");
  return operator;
}

/** Answers the last response of the path taken. */
async function deleteAccount(
  path: Path,
  person: { client: RealAuthClient; id: string },
  operator?: RealAuthClient,
) {
  if (path === "operator") {
    return (operator ?? (await signedInOperator())).call<{ code?: string }>(
      "/api/auth/admin/remove-user",
      { userId: person.id },
    );
  }
  const requested = await person.client.call("/api/auth/delete-user", {});
  expect(requested.status).toBe(200);
  // The token the emailed link carries.
  const [pending] = await db
    .select({ identifier: verification.identifier })
    .from(verification)
    .where(like(verification.identifier, "delete-account-%"));
  const token = pending?.identifier.slice("delete-account-".length);
  return person.client.call<{ code?: string }>(`/api/auth/delete-user/callback?token=${token}`);
}

async function profileOf(client: RealAuthClient) {
  const me = await client.call<ApiResponse<UserProfileDTO>>("/api/v1/me");
  return me.json.data;
}

async function exists(userId: string): Promise<boolean> {
  return (await db.select({ id: user.id }).from(user).where(eq(user.id, userId))).length > 0;
}

async function idOf(email: string): Promise<string | undefined> {
  const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  return row?.id;
}

/**
 * The organizations no deletion was asked for, but those the sign-up gives every account the test
 * leaves unnamed (`signUpWithOrganization()` names its owner's).
 */
async function organizationIds(): Promise<string[]> {
  const rows = await db
    .select({ id: organization.id })
    .from(organization)
    .where(
      and(
        isNull(organization.deletedAt),
        notInArray(organization.name, ["Organisation personnelle", "Personal organization"]),
      ),
    );
  return rows.map((row) => row.id).sort();
}

/** Every row an account deletion may change, read whole. */
async function deletionState() {
  return {
    users: await db.select().from(user).orderBy(asc(user.id)),
    sessions: await db.select().from(session).orderBy(asc(session.id)),
    accounts: await db.select().from(account).orderBy(asc(account.id)),
    organizations: await db.select().from(organization).orderBy(asc(organization.id)),
    members: await db.select().from(member).orderBy(asc(member.id)),
    invitations: await db.select().from(invitation).orderBy(asc(invitation.id)),
    audit: await db.select().from(auditLog).orderBy(asc(auditLog.id)),
  };
}

/** Runs `work` while the database refuses to delete any `user` row. */
async function withUserRowsUndeletable<T>(work: () => Promise<T>): Promise<T> {
  await db.execute(
    sql.raw(`create function keep_user_rows() returns trigger language plpgsql as $$
      begin raise exception 'user rows are kept'; end $$`),
  );
  await db.execute(
    sql.raw(`create trigger keep_user_rows before delete on "user"
      for each row execute function keep_user_rows()`),
  );
  try {
    return await work();
  } finally {
    await db.execute(sql.raw(`drop trigger keep_user_rows on "user"`));
    await db.execute(sql.raw("drop function keep_user_rows()"));
  }
}

describe("account deletion", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  for (const path of ["own", "operator"] as const) {
    it(`deletes the organizations the account was alone in, and says so (${path})`, async () => {
      const { client, organizationId, userId } = await signUpWithOrganization(
        app,
        "leaver@example.test",
        "Solo",
      );
      const operatorOrOwner = path === "own" ? userId : undefined;

      let answer: { status: number } = { status: 0 };
      const events = await platformEventsDuring(async () => {
        answer = await deleteAccount(path, { client, id: userId });
      });
      expect(answer.status).toBe(200);
      expect(await exists(userId)).toBe(false);
      expect(await organizationIds()).toEqual([]);

      // `organization.deleted` cannot be audited: its entries are purged with it.
      const deleted = events.filter((event) => event.event === "platform.organization_deleted");
      expect(deleted).toEqual([
        expect.objectContaining({ targetId: organizationId, reason: "account_deleted" }),
      ]);
      if (operatorOrOwner) expect(deleted[0]?.actorId).toBe(operatorOrOwner);
      else expect(deleted[0]?.actorId).toBe(await idOf("operator@example.test"));

      // Through the same two steps as `/organization/delete`.
      expect(await purgeDeletedOrganizations()).toBe(1);
      expect(
        await db
          .select({ id: organization.id })
          .from(organization)
          .where(eq(organization.id, organizationId)),
      ).toEqual([]);
    });

    it(`changes nothing when the account's own row cannot be deleted (${path})`, async () => {
      // The row and its erasure commit together: a deletion that fails at the
      // row leaves everything else as it was.
      const leaver = await signUpWithOrganization(app, "leaver@example.test", "Solo");
      const other = await signUpWithOrganization(app, "owner@example.test", "Acme");
      await db.insert(invitation).values({
        organizationId: other.organizationId,
        email: "leaver@example.test",
        role: "editor",
        status: "pending",
        inviterId: other.userId,
        expiresAt: new Date(Date.now() + 60_000),
      });
      const operator = path === "operator" ? await signedInOperator() : undefined;
      const before = await deletionState();

      const answer = await withUserRowsUndeletable(() =>
        deleteAccount(path, { client: leaver.client, id: leaver.userId }, operator),
      );

      expect(answer.status).toBe(500);
      expect(await deletionState()).toEqual(before);
    });

    it(`removes the account's days of activity, and no one else's (${path})`, async () => {
      const leaver = await signUpWithOrganization(app, "leaver@example.test", "Solo");
      const other = await signUpWithOrganization(app, "owner@example.test", "Acme");
      // The day in STATS_TIME_ZONE, as the middleware writes it. `current_date`
      // is the session zone's and differs for some hours of the night.
      const today = todayIn(env.STATS_TIME_ZONE);
      await db
        .insert(statsActivityDays)
        .values([
          { personId: leaver.userId, platform: "web", day: today },
          { personId: leaver.userId, platform: "mobile", day: today },
          { personId: other.userId, platform: "web", day: today },
        ])
        .onConflictDoNothing();

      expect((await deleteAccount(path, { client: leaver.client, id: leaver.userId })).status).toBe(
        200,
      );

      const left = await db
        .select({ personId: statsActivityDays.personId })
        .from(statsActivityDays);
      expect(left).toEqual([{ personId: other.userId }]);
    });

    it(`erases every invitation sent to the address, in every organization (${path})`, async () => {
      const leaver = await signUpWithOrganization(app, "leaver@example.test", "Solo");
      const other = await signUpWithOrganization(app, "owner@example.test", "Acme");
      const sent = (email: string, status: string) => ({
        organizationId: other.organizationId,
        email,
        role: "editor",
        status,
        inviterId: other.userId,
        expiresAt: new Date(Date.now() + 60_000),
      });
      await db
        .insert(invitation)
        .values([
          sent("leaver@example.test", "accepted"),
          sent("Leaver@Example.test", "pending"),
          sent("someone@example.test", "pending"),
        ]);

      expect((await deleteAccount(path, { client: leaver.client, id: leaver.userId })).status).toBe(
        200,
      );

      const left = await db.select({ email: invitation.email }).from(invitation);
      expect(left.map((row) => row.email)).toEqual(["someone@example.test"]);
    });

    it(`refuses to delete the sole owner of an organization others are in (${path})`, async () => {
      const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
      await owner.client.call("/api/auth/organization/invite-member", {
        email: "guest@example.test",
        role: "editor",
      });
      const [pending] = await db.select().from(invitation);
      const guest = new RealAuthClient(app);
      await guest.signIn("guest@example.test");
      await guest.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id });

      const refused = await deleteAccount(path, {
        client: owner.client,
        id: owner.userId,
      });
      expect(refused.status).toBe(409);
      expect(refused.json.code).toBe("SOLE_OWNER_MUST_TRANSFER");
      expect(await exists(owner.userId)).toBe(true);
      expect(await organizationIds()).toEqual([owner.organizationId]);
    });

    it(`erases the person from the audit log of the organizations that remain (${path})`, async () => {
      const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
      await owner.client.call("/api/auth/organization/invite-member", {
        email: "leaver@example.test",
        role: "editor",
      });
      const [pending] = await db.select().from(invitation);
      const leaver = new RealAuthClient(app);
      await leaver.signIn("leaver@example.test");
      await leaver.call("/api/auth/organization/accept-invitation", {
        invitationId: pending?.id,
      });
      const leaverId = (await profileOf(leaver)).id;

      expect((await deleteAccount(path, { client: leaver, id: leaverId })).status).toBe(200);

      // The organization keeps its history, which no longer names the person.
      expect(await organizationIds()).toEqual([owner.organizationId]);
      const trail = await db
        .select({
          action: auditLog.action,
          actorId: auditLog.actorId,
          actorLabel: auditLog.actorLabel,
          metadata: auditLog.metadata,
        })
        .from(auditLog)
        .where(eq(auditLog.organizationId, owner.organizationId))
        .orderBy(asc(auditLog.createdAt));
      expect(trail).toEqual([
        {
          action: "organization.created",
          actorId: owner.userId,
          actorLabel: "owner@example.test",
          metadata: { name: "Acme" },
        },
        {
          action: "member.invited",
          actorId: owner.userId,
          actorLabel: "owner@example.test",
          metadata: { email: "[erased]", role: "editor" },
        },
        {
          action: "member.joined",
          actorId: null,
          actorLabel: null,
          metadata: { role: "editor" },
        },
      ]);
    });
  }
});

/**
 * A deletion asked from the native app is completed there: the browser that
 * opens the mailed link holds no session of a person signed in on the phone.
 */
describe("a deletion asked from the app", () => {
  /** The link each deletion e-mail carried, from the dev sender's line. */
  const links: string[] = [];
  let spy: ReturnType<typeof spyOn> | null = null;
  const scheme = () => `${env.MOBILE_APP_SCHEME}://`;
  /**
   * As `@better-auth/expo` sends it: a cookie and `expo-origin`, no `Origin`.
   * The server plugin writes `Origin` from it.
   */
  const fromApp = (client: RealAuthClient, path: string, body: unknown) =>
    app.request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        cookie: client.cookieHeader(),
        "expo-origin": scheme(),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  /** The page of the web that hands the mail's token to the app (`modules/auth/app-links.ts`). */
  const appPage = async (userId: string) => {
    const [row] = await db.select({ locale: user.locale }).from(user).where(eq(user.id, userId));
    return `${new URL(env.BETTER_AUTH_URL).origin}/${row?.locale}/app/delete-account#token=`;
  };

  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
    links.length = 0;
    spy = spyOn(console, "log").mockImplementation((line: unknown) => {
      const text = String(line);
      if (text.startsWith("[email:dev]") && text.includes("url="))
        links.push(/url=(\S+)/.exec(text)?.[1] ?? "");
    });
  });

  afterEach(() => {
    spy?.mockRestore();
    spy = null;
  });

  it("is mailed the app's link with the token, and the app's post of the token deletes the account", async () => {
    const { client, userId } = await signUpWithOrganization(app, "phone@example.test", "Phone");
    expect((await fromApp(client, "/api/auth/delete-user", {})).status).toBe(200);
    const [pending] = await db
      .select({ identifier: verification.identifier })
      .from(verification)
      .where(like(verification.identifier, "delete-account-%"));
    const token = pending?.identifier.slice("delete-account-".length) ?? "";
    // An https link, since mail clients strip custom schemes. The token sits
    // in the fragment, which no browser sends to a server.
    expect(links).toEqual([`${await appPage(userId)}${token}`]);
    // The control: the account stands until the app posts the token.
    expect(await exists(userId)).toBe(true);
    const deleted = await fromApp(client, "/api/auth/delete-user", { token });
    expect(deleted.status).toBe(200);
    expect(await exists(userId)).toBe(false);
  });

  it("keeps Better Auth's link for a request of the web", async () => {
    const { client } = await signUpWithOrganization(app, "browser@example.test", "Browser");
    expect((await client.call("/api/auth/delete-user", {})).status).toBe(200);
    expect(links).toHaveLength(1);
    expect(links[0]).toContain("/delete-user/callback?token=");
    expect(links[0]?.startsWith(scheme())).toBe(false);
  });

  it("refuses the token without the session that asked for it", async () => {
    const { client, userId } = await signUpWithOrganization(app, "stolen@example.test", "Stolen");
    await fromApp(client, "/api/auth/delete-user", {});
    const token = (links[0] ?? "").split("#token=")[1] ?? "";
    expect(token).not.toBe("");
    const refused = await fromApp(new RealAuthClient(app), "/api/auth/delete-user", { token });
    expect(refused.status).toBe(401);
    expect(await exists(userId)).toBe(true);
  });
});

/**
 * The deletion enqueues, in its transaction, the job that asks PostHog to
 * erase the person, retried while PostHog refuses.
 */
describe("account deletion at the analytics' vendor", () => {
  let peer: Peer;
  let asked: { path: string; authorization: string | null; body: unknown }[];
  /** What the stand-in answers, in turn; its last answer once they are spent. */
  let answers: number[];

  beforeAll(async () => {
    await migrateJobs(jobsConnection(), [analyticsErasureJob.name]);
    await startJobSender();
  });
  afterAll(stopJobSender);

  beforeEach(async () => {
    await resetDb();
    await migrateJobs(jobsConnection(), [analyticsErasureJob.name]);
    clearTestUser();
    useRealAuth();
    asked = [];
    answers = [202];
    peer = startPeer(async (request) => {
      asked.push({
        path: new URL(request.url).pathname,
        authorization: request.headers.get("authorization"),
        body: await request.json(),
      });
      const status = answers.length > 1 ? (answers.shift() ?? 202) : (answers[0] ?? 202);
      return Response.json({ persons_found: 1, persons_queued_for_deletion: 1 }, { status });
    });
    startAnalytics({
      apiHost: peer.origin,
      personalApiKey: "phx_test_personal_key",
      projectId: "42",
    });
  });

  afterEach(async () => {
    await stopAnalytics(5_000);
    await peer.stop();
  });

  /** The erasures the deletions enqueued, by their payload. */
  const erasures = async () =>
    rawRows<{ data: { userId: string } }>(
      await db.execute(
        sql`select data from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${analyticsErasureJob.name}`,
      ),
    ).map((row) => row.data);

  for (const path of ["own", "operator"] as const) {
    it(`enqueues the person's erasure with the deletion, which PostHog takes once it answers again (${path})`, async () => {
      const { client, userId } = await signUpWithOrganization(app, "gone@example.test", "Solo");

      const answer = await deleteAccount(path, { client, id: userId });
      expect(answer.status).toBe(200);
      const [erasure, ...more] = await erasures();
      expect(erasure).toEqual({ userId });
      expect(more).toEqual([]);

      // PostHog down for the first attempt: it throws, and the queue retries.
      answers = [503, 202];
      const failed = await runJobForTest(analyticsErasureJob, erasure, {
        jobId: "j",
        attempt: 1,
      }).then(
        () => "ran",
        (error: Error) => error.message,
      );
      expect(failed).toContain("503");
      await runJobForTest(analyticsErasureJob, erasure, { jobId: "j", attempt: 2 });

      expect(asked).toEqual(
        [1, 2].map(() => ({
          path: "/api/projects/42/persons/bulk_delete/",
          authorization: "Bearer phx_test_personal_key",
          body: { distinct_ids: [userId], delete_events: true },
        })),
      );
    });
  }

  it("fails a queued erasure where the person's deletion is not configured, so it is retried and reported", async () => {
    // A worker not given the personal key and the project.
    startAnalytics(null);
    const userId = crypto.randomUUID();
    const failed = await runJobForTest(
      analyticsErasureJob,
      { userId },
      { jobId: "j", attempt: 1 },
    ).then(
      () => "ran",
      (error: Error) => error.message,
    );
    expect(failed).toContain("POSTHOG_PERSONAL_API_KEY");
    expect(asked).toEqual([]);
  });

  it("enqueues nothing when the deletion is rolled back", async () => {
    const { client, userId } = await signUpWithOrganization(app, "kept@example.test", "Solo");
    const answer = await withUserRowsUndeletable(() =>
      deleteAccount("operator", { client, id: userId }),
    );
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(await exists(userId)).toBe(true);
    expect(await erasures()).toEqual([]);
  });
});

describe("two accounts deleted at once", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("count the members of their organization one after the other, and leave none without one", async () => {
    // Two owners, alone together in one organization.
    const first = await insertTestUser();
    const second = await insertTestUser();
    const org = await insertTestOrganization(first.id);
    await addTestMember(org.id, second.id, "owner");
    const operator = new RealAuthClient(app);
    await operator.signIn("operator@example.test");

    // Holds every write to `member` back until both deletions are under way.
    const answers = await whileLocked(
      (tx) => tx`lock table member in share mode`,
      () =>
        [first, second].map((person) =>
          operator.call("/api/auth/admin/remove-user", { userId: person.id }),
        ),
      { waiters: 2 },
    );

    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    const [left] = await db.select().from(organization).where(eq(organization.id, org.id));
    // The second to count was alone: the organization went with it.
    expect(left?.deletedAt).toBeInstanceOf(Date);
  });
});

describe("the cleanup's sweep of the guests no one can reach", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("erases a guest with no session left as any account, and keeps every other", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
    const recent = new Date(now.getTime() - 60 * 60 * 1000);
    // No session left, opened two days ago: no one can sign into it again.
    const abandoned = await insertTestUser({
      isAnonymous: true,
      emailVerified: false,
      createdAt: old,
    });
    const abandonedOrg = await insertTestOrganization(abandoned.id);
    await db
      .insert(statsActivityDays)
      .values({ personId: abandoned.id, day: "2026-11-01", platform: "mobile" });
    const second = await insertTestUser({
      isAnonymous: true,
      emailVerified: false,
      createdAt: old,
    });
    // Kept: a guest still signed in, one opened within the day, a person.
    const signedIn = await insertTestUser({
      isAnonymous: true,
      emailVerified: false,
      createdAt: old,
    });
    await db.insert(session).values(createTestSession(signedIn.id));
    const opening = await insertTestUser({
      isAnonymous: true,
      emailVerified: false,
      createdAt: recent,
    });
    const person = await insertTestUser({ createdAt: old });

    // A batch of one, to prove the sweep reads the backlog batch by batch.
    const { failures } = await runTasks(authMaintenance(now, 1));
    expect(failures).toEqual([]);

    // Both abandoned guests, a batch of one apart.
    expect(await db.select().from(user).where(eq(user.id, second.id))).toEqual([]);
    const left = await db.select({ id: user.id }).from(user);
    expect(left.map((row) => row.id).sort()).toEqual([signedIn.id, opening.id, person.id].sort());
    const [org] = await db
      .select({ deletedAt: organization.deletedAt })
      .from(organization)
      .where(eq(organization.id, abandonedOrg.id));
    expect(org?.deletedAt).toBeInstanceOf(Date);
    // Its days of use go with it.
    expect(await db.select().from(statsActivityDays)).toEqual([]);
  });
});
