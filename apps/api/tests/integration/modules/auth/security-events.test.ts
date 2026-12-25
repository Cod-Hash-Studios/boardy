import { beforeEach, describe, expect, it } from "bun:test";
import { eq, like } from "drizzle-orm";
import { invitation, user, verification } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { securityEventsDuring } from "../../../helpers/logs";
import { RealAuthClient, signUpWithOrganization, testOtp } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** One record per event, by account id and address, never the email typed or the code. */
const app = createTestApp();
const EMAIL = "claire@northwind.example";
const ADDRESS = "203.0.113.7";

/** A browser at `ADDRESS`, which every record of its requests names. */
function browser(): RealAuthClient {
  const client = new RealAuthClient(app);
  client.headers["x-forwarded-for"] = ADDRESS;
  return client;
}

const idOf = async (email: string) =>
  (await db.select({ id: user.id }).from(user).where(eq(user.email, email)))[0]?.id;

/** The path and query of the link the one email logged among `lines` carries. */
function mailedLink(lines: string[]): string {
  const url = /url=(\S+)/.exec(lines.find((line) => line.startsWith("[email:dev]")) ?? "")?.[1];
  const link = new URL(url ?? "");
  return `${link.pathname}${link.search}`;
}

/** The token the emailed deletion link carries. */
async function deletionToken(): Promise<string | undefined> {
  const [pending] = await db
    .select({ identifier: verification.identifier })
    .from(verification)
    .where(like(verification.identifier, "delete-account-%"));
  return pending?.identifier.slice("delete-account-".length);
}

/** The records, as `[event, code]` pairs, in order. */
const summary = (events: Record<string, unknown>[]) =>
  events.map((event) => [event.event, event.code ?? null]);

describe("security events", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("records a sign-in, its failures and a spent code, naming no email and no code", async () => {
    const client = browser();
    await client.call("/api/auth/email-otp/send-verification-otp", {
      email: EMAIL,
      type: "sign-in",
    });
    const wrong = testOtp() === "000000" ? "111111" : "000000";
    const { events } = await securityEventsDuring(async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        await client.call("/api/auth/sign-in/email-otp", { email: EMAIL, otp: wrong });
      }
      await client.call("/api/auth/email-otp/send-verification-otp", {
        email: EMAIL,
        type: "sign-in",
      });
      expect(
        (await client.call("/api/auth/sign-in/email-otp", { email: EMAIL, otp: testOtp() })).status,
      ).toBe(200);
    });
    expect(summary(events)).toEqual([
      ["auth.sign_in_failed", "INVALID_OTP"],
      ["auth.sign_in_failed", "INVALID_OTP"],
      ["auth.sign_in_failed", "INVALID_OTP"],
      ["auth.code_exhausted", "TOO_MANY_ATTEMPTS"],
      ["auth.signed_in", null],
    ]);
    expect(events.at(-1)).toEqual({
      event: "auth.signed_in",
      userId: await idOf(EMAIL),
      clientAddress: ADDRESS,
      path: "/sign-in/email-otp",
      method: "email-otp",
    });
    expect(events[0]).toMatchObject({ userId: null, clientAddress: ADDRESS });
    const recorded = JSON.stringify(events);
    expect(recorded).not.toContain(EMAIL);
    expect(recorded).not.toContain(testOtp());
    expect(recorded).not.toContain(wrong);
  });

  it("records a limit hit", async () => {
    const client = browser();
    const { events } = await securityEventsDuring(async () => {
      for (let sent = 0; sent < 6; sent++) {
        await client.call("/api/auth/email-otp/send-verification-otp", {
          email: EMAIL,
          type: "sign-in",
        });
      }
    });
    expect(summary(events)).toEqual([["auth.throttled", "RATE_LIMITED"]]);
    expect(events[0]).toMatchObject({
      userId: null,
      clientAddress: ADDRESS,
      path: "/email-otp/send-verification-otp",
    });
  });

  it("records a sign-out", async () => {
    const client = browser();
    await client.signIn(EMAIL);
    const { events } = await securityEventsDuring(() => client.call("/api/auth/sign-out", {}));
    expect(events).toEqual([
      {
        event: "auth.signed_out",
        userId: await idOf(EMAIL),
        clientAddress: ADDRESS,
        path: "/sign-out",
      },
    ]);
  });

  it("records each refusal of the hooks and of the API, with the account refused", async () => {
    const client = browser();
    await client.signIn(EMAIL);
    const userId = await idOf(EMAIL);
    await db.update(user).set({ banned: true }).where(eq(user.email, EMAIL));
    const { events } = await securityEventsDuring(async () => {
      expect((await client.call("/api/auth/organization/list")).status).toBe(403);
      expect((await client.call("/api/v1/me")).status).toBe(403);
    });
    expect(events).toEqual([
      {
        event: "auth.refused",
        userId,
        clientAddress: ADDRESS,
        path: "/organization/list",
        code: "ACCOUNT_BANNED",
      },
      {
        event: "auth.refused",
        userId,
        clientAddress: ADDRESS,
        path: "/api/v1/me",
        code: "ACCOUNT_BANNED",
      },
    ]);
  });

  it("records a refusal an endpoint's callback makes", async () => {
    // Refused past the `before` hook, by `deleteUser.beforeDelete`.
    const owner = await signUpWithOrganization(app, EMAIL, "Northwind");
    owner.client.headers["x-forwarded-for"] = ADDRESS;
    await owner.client.call("/api/auth/organization/invite-member", {
      email: "paul@acme.example",
      role: "editor",
    });
    const [pending] = await db.select().from(invitation);
    const guest = new RealAuthClient(app);
    await guest.signIn("paul@acme.example");
    await guest.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id });

    expect((await owner.client.call("/api/auth/delete-user", {})).status).toBe(200);
    const token = await deletionToken();
    const { events } = await securityEventsDuring(async () => {
      const refused = await owner.client.call(`/api/auth/delete-user/callback?token=${token}`);
      expect(refused.status).toBe(409);
    });
    expect(events).toEqual([
      {
        event: "auth.refused",
        userId: owner.userId,
        clientAddress: ADDRESS,
        path: "/delete-user/callback",
        code: "SOLE_OWNER_MUST_TRANSFER",
      },
    ]);
  });

  it("records an address change asked and done, and an account deleted", async () => {
    const owner = await signUpWithOrganization(app, EMAIL, "Northwind");
    owner.client.headers["x-forwarded-for"] = ADDRESS;
    const { events, lines } = await securityEventsDuring(async () => {
      await owner.client.call("/api/auth/change-email", {
        newEmail: "claire@northwind-group.example",
      });
    });
    expect(summary(events)).toEqual([["auth.email_change_requested", null]]);
    // Without a mail key, each email is logged with its link.
    const proven = await securityEventsDuring(() => owner.client.send(mailedLink(lines)));
    const changed = await securityEventsDuring(() => owner.client.send(mailedLink(proven.lines)));
    expect(changed.events).toEqual([
      {
        event: "auth.email_changed",
        userId: owner.userId,
        clientAddress: ADDRESS,
        path: "/verify-email",
      },
    ]);

    await owner.client.call("/api/auth/delete-user", {});
    const token = await deletionToken();
    const deleted = await securityEventsDuring(() =>
      owner.client.call(`/api/auth/delete-user/callback?token=${token}`),
    );
    expect(deleted.events).toEqual([
      { event: "auth.account_deleted", userId: owner.userId, clientAddress: ADDRESS },
    ]);
  });
});
