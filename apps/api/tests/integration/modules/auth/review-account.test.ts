import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { env } from "../../../../src/config/env";
import { member, organization, user } from "../../../../src/db/schema";
import { ensureReviewAccount } from "../../../../src/modules/auth/review-account-setup";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { addTestMember, insertTestUser } from "../../../helpers/factories";
import { securityEventsDuring } from "../../../helpers/logs";
import { RealAuthClient } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/**
 * A store reviewer signs in with the listing's fixed code while the three
 * variables are set and the day has not passed. Otherwise it is a wrong code.
 */
const app = createTestApp();
const CODE = "40913372615584093721946603287115";
const ADDRESS = "review@store-review.example";
const DAY = 24 * 60 * 60 * 1000;

async function signIn(email: string, otp: string, client = new RealAuthClient(app)) {
  const answer = await client.call<{ token?: string }>("/api/auth/sign-in/email-otp", {
    email,
    otp,
  });
  return { status: answer.status, signedIn: Boolean(answer.json?.token) };
}

describe("the review account", () => {
  const kept = env.reviewAccount;

  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
    env.reviewAccount = { email: ADDRESS, code: CODE, until: new Date(Date.now() + 30 * DAY) };
  });

  afterEach(() => {
    env.reviewAccount = kept;
  });

  it("is made once by its job, alone in an organization of its own, however often it runs", async () => {
    await ensureReviewAccount(ADDRESS);
    await ensureReviewAccount(ADDRESS);
    const accounts = await db
      .select({ id: user.id, flagged: user.isReviewAccount, verified: user.emailVerified })
      .from(user)
      .where(eq(user.email, ADDRESS));
    expect(accounts).toEqual([{ id: expect.any(String), flagged: true, verified: true }]);
    const memberships = await db
      .select()
      .from(member)
      .where(eq(member.userId, accounts[0]?.id ?? ""));
    expect(memberships).toHaveLength(1);
    expect(await db.select().from(organization)).toHaveLength(1);
  });

  it("signs the reviewer in with the code, once recorded, the address in any case", async () => {
    await ensureReviewAccount(ADDRESS);
    const { events } = await securityEventsDuring(async () => {
      expect(await signIn("Review@Store-Review.EXAMPLE", CODE)).toEqual({
        status: 200,
        signedIn: true,
      });
    });
    expect(events.filter((event) => event.event === "auth.review_signed_in")).toHaveLength(1);
  });

  it("refuses a wrong code", async () => {
    await ensureReviewAccount(ADDRESS);
    expect((await signIn(ADDRESS, `${CODE.slice(0, -1)}6`)).signedIn).toBe(false);
  });

  it("refuses once its day has passed", async () => {
    await ensureReviewAccount(ADDRESS);
    env.reviewAccount = { email: ADDRESS, code: CODE, until: new Date(Date.now() - DAY) };
    expect((await signIn(ADDRESS, CODE)).signedIn).toBe(false);
  });

  it("refuses while its variables are unset", async () => {
    await ensureReviewAccount(ADDRESS);
    env.reviewAccount = null;
    expect((await signIn(ADDRESS, CODE)).signedIn).toBe(false);
  });

  it("refuses a real person's account the variable names: one no job flagged", async () => {
    await insertTestUser({ email: ADDRESS });
    expect((await signIn(ADDRESS, CODE)).signedIn).toBe(false);
  });

  it("is never made of an account the job did not create, which it refuses to flag", async () => {
    await insertTestUser({ email: ADDRESS });
    expect(
      await ensureReviewAccount(ADDRESS).then(
        () => "flagged",
        (error: Error) => error.message,
      ),
    ).toMatch(/not made by this job/);
    const [row] = await db
      .select({ flagged: user.isReviewAccount })
      .from(user)
      .where(eq(user.email, ADDRESS));
    expect(row?.flagged).toBe(false);
  });

  it("refuses the account once it shares an organization", async () => {
    await ensureReviewAccount(ADDRESS);
    const [own] = await db.select({ id: organization.id }).from(organization);
    const other = await insertTestUser({ email: "colleague@example.test" });
    await addTestMember(own?.id ?? "", other.id, "editor");
    expect((await signIn(ADDRESS, CODE)).signedIn).toBe(false);
  });

  it("mails no deletion link to the address: no one receives mail there", async () => {
    await ensureReviewAccount(ADDRESS);
    const client = new RealAuthClient(app);
    expect((await signIn(ADDRESS, CODE, client)).signedIn).toBe(true);
    const { lines } = await securityEventsDuring(() => client.call("/api/auth/delete-user", {}));
    expect(lines.filter((line) => line.startsWith("[email:dev]"))).toEqual([]);
  });

  it("mails no code to the address", async () => {
    await ensureReviewAccount(ADDRESS);
    const { lines } = await securityEventsDuring(() =>
      new RealAuthClient(app).call("/api/auth/email-otp/send-verification-otp", {
        email: ADDRESS,
        type: "sign-in",
      }),
    );
    expect(lines.filter((line) => line.startsWith("[email:dev]"))).toEqual([]);
  });
});
