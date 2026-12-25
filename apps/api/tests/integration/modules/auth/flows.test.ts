import { beforeEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { until } from "@app/testing/wait";
import { type ApiResponse, DEFAULT_LOCALE, LIMITS, LOCALES } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { MINUTE, SECOND } from "@app/utils/time";
import { asc, eq } from "drizzle-orm";
import { auditLog, invitation, user } from "../../../../src/db/schema";
import * as resend from "../../../../src/integrations/resend/client";
import { emailCopy } from "../../../../src/modules/notifications/copy";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient, testOtp } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** Through the real Better Auth instance: the rest of the suite uses the stand-in. */
const app = createTestApp();

type Profile = ApiResponse<UserProfileDTO>;

/** Of one organization when named, since every account's sign-up records its own's creation. */
async function auditTrail(organizationId?: string) {
  const rows = await db
    .select()
    .from(auditLog)
    .where(organizationId ? eq(auditLog.organizationId, organizationId) : undefined)
    .orderBy(asc(auditLog.createdAt));
  return rows.map((row) => ({
    action: row.action,
    actorId: row.actorId,
    actorLabel: row.actorLabel,
    metadata: row.metadata,
  }));
}

/** Named, so the audit label shows the name. The unnamed guest's falls back to the email. */
async function ownerWithOrganization() {
  const owner = new RealAuthClient(app);
  await owner.signIn("owner@example.test");
  expect((await owner.patch("/api/v1/me", { name: "Olive Owner" }, 1)).status).toBe(200);
  const created = await owner.call<{ id: string }>("/api/auth/organization/create", {
    name: "Acme",
    slug: "acme",
  });
  expect(created.status).toBe(200);
  const me = await owner.call<Profile>("/api/v1/me");
  return { owner, organizationId: created.json.id, ownerId: me.json.data.id };
}

/** A second person invited by the owner, signed in and joined. */
async function joinedMember(owner: RealAuthClient) {
  await owner.call("/api/auth/organization/invite-member", {
    email: "guest@example.test",
    role: "editor",
  });
  const [pending] = await db.select().from(invitation);
  const guest = new RealAuthClient(app);
  await guest.signIn("guest@example.test");
  const accepted = await guest.call("/api/auth/organization/accept-invitation", {
    invitationId: pending?.id,
  });
  expect(accepted.status).toBe(200);
  const me = await guest.call<Profile>("/api/v1/me");
  return { guest, guestId: me.json.data.id, profile: me.json.data };
}

describe("authentication through the real Better Auth", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("signs a person in with the emailed code, and the API recognises the session", async () => {
    const client = new RealAuthClient(app);
    const anonymous = await client.call("/api/v1/me");
    expect(anonymous.status).toBe(401);

    const signedIn = await client.signIn("person@example.test");
    expect(signedIn.status).toBe(200);

    const me = await client.call<Profile>("/api/v1/me");
    expect(me.status).toBe(200);
    expect(me.json.data.email).toBe("person@example.test");
    // No organization is made with the account: the onboarding makes the first (decision 0027).
    expect(me.json.data.activeOrganizationId).toBeNull();
  });

  it("invalidates a code after three wrong attempts", async () => {
    const client = new RealAuthClient(app);
    const email = "person@example.test";
    await client.call("/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
    for (let attempt = 0; attempt < 3; attempt++) {
      const wrong = await client.call<{ code: string }>("/api/auth/sign-in/email-otp", {
        email,
        otp: "000000",
      });
      expect(wrong.json.code).toBe("INVALID_OTP");
    }

    // The right code no longer works: the attempts are spent, not merely counted.
    const right = await client.call<{ code: string }>("/api/auth/sign-in/email-otp", {
      email,
      otp: testOtp(),
    });
    expect(right.status).toBe(403);
    expect(right.json.code).toBe("TOO_MANY_ATTEMPTS");
  });

  it("refuses a code past its lifetime, and takes one within it", async () => {
    const email = "person@example.test";
    const sentAt = new Date("2026-03-02T09:00:00Z");
    const lifetime = LIMITS.signInCodeMinutes * MINUTE;
    const signInAt = async (sent: Date, used: Date) => {
      const client = new RealAuthClient(app);
      setSystemTime(sent);
      await client.call("/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
      setSystemTime(used);
      return client.call<{ code: string }>("/api/auth/sign-in/email-otp", {
        email,
        otp: testOtp(),
      });
    };
    try {
      const late = await signInAt(sentAt, new Date(sentAt.getTime() + lifetime + SECOND));
      expect({ status: late.status, code: late.json.code }).toEqual({
        status: 400,
        code: "OTP_EXPIRED",
      });
      // The control: a code used a second before its end signs in.
      const again = new Date(sentAt.getTime() + lifetime + 2 * SECOND);
      expect((await signInAt(again, new Date(again.getTime() + lifetime - SECOND))).status).toBe(
        200,
      );
    } finally {
      setSystemTime();
    }
  });

  it("records who created an organization, and makes it the active one", async () => {
    const { owner, organizationId, ownerId } = await ownerWithOrganization();

    const me = await owner.call<Profile>("/api/v1/me");
    expect(me.json.data.activeOrganizationId).toBe(organizationId);
    expect(await auditTrail(organizationId)).toEqual([
      {
        action: "organization.created",
        actorId: ownerId,
        actorLabel: "Olive Owner",
        metadata: { name: "Acme" },
      },
    ]);
  });

  it("brings an invited person into the organization, and records both steps", async () => {
    const { owner, organizationId, ownerId } = await ownerWithOrganization();
    const { guestId, profile } = await joinedMember(owner);

    // Accepting makes the organization active; nothing on the client has to.
    expect(profile.activeOrganizationId).toBe(organizationId);
    expect((await auditTrail(organizationId)).slice(1)).toEqual([
      {
        action: "member.invited",
        actorId: ownerId,
        actorLabel: "Olive Owner",
        metadata: { email: "guest@example.test", role: "editor" },
      },
      {
        action: "member.joined",
        actorId: guestId,
        actorLabel: "guest@example.test",
        metadata: { role: "editor" },
      },
    ]);
  });

  it("records who cancelled an invitation", async () => {
    const { owner, ownerId } = await ownerWithOrganization();
    await owner.call("/api/auth/organization/invite-member", {
      email: "guest@example.test",
      role: "editor",
    });
    const [pending] = await db.select().from(invitation);
    const cancelled = await owner.call("/api/auth/organization/cancel-invitation", {
      invitationId: pending?.id,
    });
    expect(cancelled.status).toBe(200);
    expect((await auditTrail()).at(-1)).toEqual({
      action: "member.invitation_cancelled",
      actorId: ownerId,
      actorLabel: "Olive Owner",
      metadata: { email: "guest@example.test" },
    });
  });

  it("records a member who left, as their own removal", async () => {
    const { owner, organizationId } = await ownerWithOrganization();
    const { guest, guestId } = await joinedMember(owner);
    const left = await guest.call("/api/auth/organization/leave", { organizationId });
    expect(left.status).toBe(200);
    expect((await auditTrail()).at(-1)).toEqual({
      action: "member.removed",
      actorId: guestId,
      actorLabel: "guest@example.test",
      metadata: { role: "editor" },
    });
  });

  it("answers 400, not 500, to an id that is not a UUID", async () => {
    // Better Auth hands ids straight to the adapter, and Postgres refuses a malformed uuid.
    const { owner } = await ownerWithOrganization();
    const calls: [string, Record<string, unknown>?][] = [
      [
        "/api/auth/organization/invite-member",
        { email: "guest@example.test", role: "editor", organizationId: "x" },
      ],
      ["/api/auth/organization/update-member-role", { memberId: "x", role: "admin" }],
      ["/api/auth/organization/accept-invitation", { invitationId: "x" }],
      ["/api/auth/organization/cancel-invitation", { invitationId: "x" }],
      ["/api/auth/organization/set-active", { organizationId: "x" }],
      ["/api/auth/organization/delete", { organizationId: "x" }],
      ["/api/auth/organization/get-full-organization?organizationId=x"],
      ["/api/auth/organization/get-invitation?id=x"],
      // An address or a member id; anything else would reach the uuid column.
      ["/api/auth/organization/remove-member", { memberIdOrEmail: "x" }],
    ];
    for (const [path, body] of calls) {
      const res = await owner.call<{ code?: string } | null>(path, body);
      // The web maps the code and never reads Better Auth's messages.
      expect({ path, status: res.status, code: res.json?.code }).toEqual({
        path,
        status: 400,
        code: "VALIDATION_ERROR",
      });
    }
    expect(await db.select().from(invitation)).toHaveLength(0);
  });

  it("holds a name to the bounds the web's forms state", async () => {
    const { owner } = await ownerWithOrganization();
    const calls: [string, string][] = [
      ["/api/v1/me", "x".repeat(LIMITS.personNameMin - 1)],
      ["/api/v1/me", "x".repeat(LIMITS.personName + 1)],
      ["/api/v1/organization", "x".repeat(LIMITS.organizationNameMin - 1)],
      ["/api/v1/organization", "x".repeat(LIMITS.organizationName + 1)],
    ];
    for (const [path, name] of calls) {
      const res = await owner.patch<{ code?: string } | null>(path, { name }, 1);
      expect({ path, status: res.status, code: res.json?.code }).toEqual({
        path,
        status: 400,
        code: "VALIDATION_ERROR",
      });
    }
    const named = "x".repeat(LIMITS.personNameMin);
    expect((await owner.patch("/api/v1/me", { name: named }, 2)).status).toBe(200);
  });

  it("records a role change with the role before and after", async () => {
    const { owner, ownerId } = await ownerWithOrganization();
    const { guest, guestId } = await joinedMember(owner);
    // Read as the members screen reads them.
    const members = await owner.call<{ members: { id: string; userId: string }[] }>(
      "/api/auth/organization/get-full-organization",
    );
    const membership = members.json.members.find((m) => m.userId === guestId);

    await owner.call("/api/auth/organization/update-member-role", {
      memberId: membership?.id,
      role: "admin",
    });

    expect((await auditTrail()).at(-1)).toEqual({
      action: "member.role_changed",
      actorId: ownerId,
      actorLabel: "Olive Owner",
      metadata: { from: "editor", to: "admin" },
    });
    // The new role takes effect on the next request, without a new session.
    expect((await guest.call("/api/v1/audit")).status).toBe(200);
  });

  it("takes the organization away from a removed member on their next request", async () => {
    const { owner, ownerId } = await ownerWithOrganization();
    const { guest } = await joinedMember(owner);

    const removed = await owner.call("/api/auth/organization/remove-member", {
      memberIdOrEmail: "guest@example.test",
    });
    expect(removed.status).toBe(200);

    // Their session still names the organization; membership is re-read.
    const me = await guest.call<Profile>("/api/v1/me");
    expect(me.json.data.activeOrganizationId).toBeNull();
    const scoped = await guest.call<{ code: string }>("/api/v1/audit");
    expect(scoped.status).toBe(403);
    expect(scoped.json.code).toBe("NO_ACTIVE_ORGANIZATION");
    expect((await auditTrail()).at(-1)).toMatchObject({
      action: "member.removed",
      actorId: ownerId,
    });
  });

  it("makes an account named in ADMIN_EMAILS after its creation an admin at its next sign-in, its role read again", async () => {
    // The account exists as a plain one, as it would have before its address joined ADMIN_EMAILS.
    const operator = new RealAuthClient(app);
    await operator.signIn("operator@example.test");
    const id = (await operator.call<Profile>("/api/v1/me")).json.data.id;
    await db.update(user).set({ role: "user" }).where(eq(user.id, id));
    const person = new RealAuthClient(app);
    await person.signIn("person@example.test");
    const personId = (await person.call<Profile>("/api/v1/me")).json.data.id;

    const again = new RealAuthClient(app);
    expect((await again.signIn("operator@example.test")).status).toBe(200);
    const roleOf = async (who: string) =>
      (await db.select({ role: user.role }).from(user).where(eq(user.id, who)))[0]?.role;
    expect(await roleOf(id)).toBe("admin");
    // An address no list names stays as it was.
    await new RealAuthClient(app).signIn("person@example.test");
    expect(await roleOf(personId)).toBe("user");
  });

  it("ends a banned account's session, and refuses its next sign-in", async () => {
    const person = new RealAuthClient(app);
    await person.signIn("person@example.test");
    const me = await person.call<Profile>("/api/v1/me");

    // ADMIN_EMAILS in .env.test makes this address a platform admin on creation.
    const operator = new RealAuthClient(app);
    await operator.signIn("operator@example.test");
    const banned = await operator.call("/api/auth/admin/ban-user", { userId: me.json.data.id });
    expect(banned.status).toBe(200);

    expect((await person.call("/api/v1/me")).status).toBe(401);
    const again = await person.signIn("person@example.test");
    expect(again.status).toBe(403);
  });

  it("accepts every configured locale on the profile, and refuses another", async () => {
    const client = new RealAuthClient(app);
    await client.signIn("person@example.test");
    for (const locale of LOCALES) {
      expect((await client.call("/api/auth/update-user", { locale })).status).toBe(200);
    }
    expect((await client.call("/api/auth/update-user", { locale: "xx" })).status).toBe(400);
  });

  it("refuses a name that is empty or only spaces, and keeps the one given", async () => {
    const client = new RealAuthClient(app);
    await client.signIn("person@example.test");
    expect((await client.patch("/api/v1/me", { name: "Claire" }, 1)).status).toBe(200);
    for (const name of ["", "   "]) {
      const refused = await client.patch<{ code: string }>("/api/v1/me", { name }, 2);
      expect(refused.status).toBe(400);
      expect(refused.json.code).toBe("VALIDATION_ERROR");
    }
    const me = await client.call<ApiResponse<UserProfileDTO>>("/api/v1/me");
    expect(me.json.data.name).toBe("Claire");
  });

  it("refuses a name on Better Auth's own update, which writes past the name's revision", async () => {
    const client = new RealAuthClient(app);
    await client.signIn("person@example.test");
    expect((await client.patch("/api/v1/me", { name: "Claire" }, 1)).status).toBe(200);
    // A language alone still passes: the header's switcher writes it there.
    const refused = await client.call<{ code: string }>("/api/auth/update-user", {
      name: "Mallory",
      locale: "en",
    });
    expect(refused.status).toBe(400);
    expect(refused.json.code).toBe("VALIDATION_ERROR");
    const me = await client.call<ApiResponse<UserProfileDTO>>("/api/v1/me");
    expect(me.json.data).toMatchObject({ name: "Claire", revision: 2 });
    expect((await client.call("/api/auth/update-user", { locale: "en" })).status).toBe(200);
  });

  it("refuses the platform admin API to an ordinary user", async () => {
    const person = new RealAuthClient(app);
    await person.signIn("person@example.test");
    const listed = await person.call("/api/auth/admin/list-users");
    expect(listed.status).toBe(403);
  });
});

/**
 * Better Auth sends no code to some addresses with no account. Waiting for
 * the send would make that a measurable delay, so the answer never waits.
 */
describe("the sign-in code email", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  const requestCode = () =>
    new RealAuthClient(app).call("/api/auth/email-otp/send-verification-otp", {
      email: "person@test.dev",
      type: "sign-in",
    });

  it("answers while the mail provider has not", async () => {
    const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
    const send = spyOn(resend, "sendWithResend").mockImplementation(() => new Promise(() => {}));
    try {
      const answer = await Promise.race([
        requestCode(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
      ]);
      expect(answer?.status).toBe(200);
      // The message is rendered before it is handed over: the send starts after.
      await until("the send to start", () => send.mock.calls.length > 0, { timeoutMs: 2_000 });
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      configured.mockRestore();
      send.mockRestore();
    }
  });

  /** The request's `Accept-Language` decides only for an address with no stored person. */
  it("writes the code in the person's stored language, and in the request's for a new address", async () => {
    const stored = DEFAULT_LOCALE;
    const asked = LOCALES.find((locale) => locale !== stored) ?? stored;
    const person = new RealAuthClient(app);
    await person.signIn("person@test.dev");
    expect((await person.call("/api/auth/update-user", { locale: stored })).status).toBe(200);

    const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
    const subjects = new Map<string, string>();
    const send = spyOn(resend, "sendWithResend").mockImplementation(async (message) => {
      subjects.set(String(message.to), message.subject);
      return { id: `email_${subjects.size}` };
    });
    try {
      for (const email of ["person@test.dev", "new@test.dev"])
        expect(
          (
            await new RealAuthClient(app).call(
              "/api/auth/email-otp/send-verification-otp",
              { email, type: "sign-in" },
              { "accept-language": asked },
            )
          ).status,
        ).toBe(200);
      await until("both codes to be sent", () => subjects.size === 2);
      expect(Object.fromEntries(subjects)).toEqual({
        "person@test.dev": emailCopy[stored].otp["sign-in"].subject,
        "new@test.dev": emailCopy[asked].otp["sign-in"].subject,
      });
    } finally {
      configured.mockRestore();
      send.mockRestore();
    }
  });

  it("reports a send that failed", async () => {
    const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
    const send = spyOn(resend, "sendWithResend").mockRejectedValue(new Error("provider down"));
    const reported: string[] = [];
    const errors = spyOn(console, "error").mockImplementation((line: unknown) => {
      reported.push(String(line));
    });
    try {
      expect((await requestCode()).status).toBe(200);
      // The send runs after the answer: its failure is reported once it settles.
      await until("the failed send to be reported", () =>
        reported.some((line) => line.includes("a sign-in code was not sent")),
      );
    } finally {
      configured.mockRestore();
      send.mockRestore();
      errors.mockRestore();
    }
  });
});
