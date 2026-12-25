import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { eq, like, sql } from "drizzle-orm";
import { session, throttle, user } from "../../../../src/db/schema";
import { setSignInOptions } from "../../../../src/modules/auth/sign-in-options";
import { mailboxBudgetKey } from "../../../../src/modules/auth/throttles";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient, signUpWithOrganization, testOtp } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/**
 * Budgets are spent directly in `throttle`, since reaching them by requests
 * takes minutes. `rate-limit.test.ts` covers the counter.
 */
const app = createTestApp();

const ADDRESS = "203.0.113.7";

async function counters(prefix: string) {
  const rows = await db
    .select({ key: throttle.key, count: throttle.count })
    .from(throttle)
    .where(like(throttle.key, `${prefix}%`));
  return rows.sort((a, b) => a.key.localeCompare(b.key));
}

/** A budget already spent, in a window that started now. */
async function spent(key: string) {
  await db
    .insert(throttle)
    .values({ key, count: 999, windowStart: sql`now()` })
    .onConflictDoUpdate({ target: throttle.key, set: { count: 999, windowStart: sql`now()` } });
}

/** Someone signed in from `address`; the sign-in spends only credential budgets. */
async function signedIn(email: string, address = ADDRESS) {
  const client = new RealAuthClient(app);
  client.headers["x-forwarded-for"] = address;
  expect((await client.signIn(email)).status).toBe(200);
  const me = await client.call<ApiResponse<UserProfileDTO>>("/api/v1/me");
  return { client, userId: me.json.data.id };
}

// A test that moved the clock leaves it moved for none after it.
afterEach(() => {
  setSystemTime();
});

describe("the request budget on /api/auth/*", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("charges an anonymous request to the client address, per path", async () => {
    const client = new RealAuthClient(app);
    client.headers["x-forwarded-for"] = ADDRESS;
    await client.call("/api/auth/email-otp/send-verification-otp", {
      email: "person@example.test",
      type: "sign-in",
    });
    await client.call("/api/auth/get-session");
    expect(await counters("auth-")).toEqual([
      { key: `auth-ip:${ADDRESS}:/email-otp/send-verification-otp`, count: 1 },
      { key: `auth-ip:${ADDRESS}:/get-session`, count: 1 },
    ]);
  });

  it("charges the address the API decided, and Better Auth records that one on the session", async () => {
    // The caller writes the start of `x-forwarded-for` and the edge appends
    // what it saw. Better Auth, reading the chain itself, would record none.
    const { userId } = await signedIn("person@example.test", `6.6.6.6, ${ADDRESS}`);
    const keys = (await counters("auth-ip:")).map((row) => row.key);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key.startsWith(`auth-ip:${ADDRESS}:`)).toBe(true);
    const sessions = await db
      .select({ ipAddress: session.ipAddress })
      .from(session)
      .where(eq(session.userId, userId));
    expect(sessions).toEqual([{ ipAddress: ADDRESS }]);
  });

  it("refuses a credential path once the address has spent its budget, and says when to retry and which limit", async () => {
    await spent(`auth-ip:${ADDRESS}:/email-otp/send-verification-otp`);
    const client = new RealAuthClient(app);
    client.headers["x-forwarded-for"] = ADDRESS;
    const refused = await client.call("/api/auth/email-otp/send-verification-otp", {
      email: "person@example.test",
      type: "sign-in",
    });
    expect(refused.status).toBe(429);
    expect((refused.json as { code?: string }).code).toBe("RATE_LIMITED");
    const wait = Number(refused.headers.get("retry-after"));
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(refused.headers.get("ratelimit-policy")).toBe('"auth-credential";q=10;w=60');
    expect(refused.headers.get("ratelimit")).toBe(`"auth-credential";r=0;t=${wait}`);
  });

  it("charges nothing for the session lookups the API makes in process", async () => {
    // `auth.api.getSession` runs the same hook with no request, so no client to charge.
    const { client } = await signedIn("person@example.test");
    const before = await counters("auth-");
    expect((await client.call("/api/v1/me")).status).toBe(200);
    expect(await counters("auth-")).toEqual(before);
  });

  it("gives each signed-in account its own budget on a session path, whatever address it shares", async () => {
    // Colleagues share one office address: one exhausting the budget must not refuse the others.
    const first = await signedIn("first@example.test");
    const second = await signedIn("second@example.test");
    await spent(`auth-user:${first.userId}:/get-session`);

    expect((await first.client.call("/api/auth/get-session")).status).toBe(429);
    expect((await second.client.call("/api/auth/get-session")).status).toBe(200);
  });

  it("does not refuse a signed-in account for what anonymous callers at its address spent", async () => {
    await spent(`auth-ip:${ADDRESS}:/get-session`);
    const { client } = await signedIn("person@example.test");
    expect((await client.call("/api/auth/get-session")).status).toBe(200);

    // The control: the anonymous caller at that address is refused.
    const anonymous = new RealAuthClient(app);
    anonymous.headers["x-forwarded-for"] = ADDRESS;
    expect((await anonymous.call("/api/auth/get-session")).status).toBe(429);
  });

  it("charges a signed-in account's sign-out to the account, not to the address", async () => {
    // Signing out guesses nothing, so one office must not share ten sign-outs a minute.
    await spent(`auth-ip:${ADDRESS}:/sign-out`);
    const { client, userId } = await signedIn("person@example.test");
    expect((await client.call("/api/auth/sign-out", {})).status).toBe(200);
    expect(await counters(`auth-user:${userId}:/sign-out`)).toEqual([
      { key: `auth-user:${userId}:/sign-out`, count: 1 },
    ]);
  });

  it("keeps a signed-in account on the address budget for a credential path", async () => {
    // A session does not make guessing cheaper: credential routes stay on the address.
    const { client } = await signedIn("person@example.test");
    await spent(`auth-ip:${ADDRESS}:/email-otp/send-verification-otp`);
    const refused = await client.call("/api/auth/email-otp/send-verification-otp", {
      email: "person@example.test",
      type: "sign-in",
    });
    expect(refused.status).toBe(429);
  });
});

describe("the sign-in code budget per email", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("refuses a sixth code within its window, saying when to ask again", async () => {
    const client = new RealAuthClient(app);
    const send = () =>
      client.call("/api/auth/email-otp/send-verification-otp", {
        email: "person@example.test",
        type: "sign-in",
      });
    for (let request = 0; request < 5; request++) expect((await send()).status).toBe(200);

    const sixth = await send();
    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("refuses an eleventh attempt within the hour, across codes and addresses", async () => {
    // An attacker rotating addresses asks for a new code after each three
    // wrong attempts. Only the email's own budget holds.
    const email = "person@example.test";
    const client = new RealAuthClient(app);
    // Better Auth takes the latest code by creation time. Two in one
    // millisecond could pick the exhausted one, so attempts are a second apart.
    const start = Date.now();
    for (let attempt = 0; attempt < 10; attempt++) {
      setSystemTime(new Date(start + attempt * 1000));
      client.headers["x-forwarded-for"] = `198.51.100.${attempt + 1}`;
      if (attempt % 3 === 0) {
        const sent = await client.call("/api/auth/email-otp/send-verification-otp", {
          email,
          type: "sign-in",
        });
        expect(sent.status).toBe(200);
      }
      const wrong = await client.call<{ code: string }>("/api/auth/sign-in/email-otp", {
        email,
        otp: "000000",
      });
      expect(wrong.json.code).toBe("INVALID_OTP");
    }

    setSystemTime(new Date(start + 10 * 1000));
    client.headers["x-forwarded-for"] = "198.51.100.99";
    await client.call("/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
    const right = await client.call("/api/auth/sign-in/email-otp", { email, otp: testOtp() });
    expect(right.status).toBe(429);
    const wait = Number(right.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60 * 60);

    // The control: another address's owner is not held by this one's budget.
    const other = await client.signIn("other@example.test");
    expect(other.status).toBe(200);
  });

  it("refuses attempts once the day's budget is spent", async () => {
    await spent(`otp-verify-day:${mailboxBudgetKey("person@example.test")}`);
    const client = new RealAuthClient(app);
    await client.call("/api/auth/email-otp/send-verification-otp", {
      email: "person@example.test",
      type: "sign-in",
    });
    const refused = await client.call("/api/auth/sign-in/email-otp", {
      email: "Person@Example.test",
      otp: testOtp(),
    });
    expect(refused.status).toBe(429);
  });

  it("refuses codes once the day's sending budget is spent", async () => {
    await spent(`otp-send-day:${mailboxBudgetKey("person@example.test")}`);
    const client = new RealAuthClient(app);
    const refused = await client.call("/api/auth/email-otp/send-verification-otp", {
      email: "person@example.test",
      type: "sign-in",
    });
    expect(refused.status).toBe(429);
  });
});

describe("the invitation budget per organization", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("refuses invitations once the organization has spent its budget", async () => {
    const { client, organizationId } = await signUpWithOrganization(
      app,
      "owner@example.test",
      "Acme",
    );
    await spent(`invite:${organizationId}`);
    const refused = await client.call("/api/auth/organization/invite-member", {
      email: "guest@example.test",
      role: "editor",
    });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).not.toBeNull();
  });

  it("does not let one organization spend another's budget", async () => {
    const acme = await signUpWithOrganization(app, "owner@example.test", "Acme");
    const rival = await signUpWithOrganization(app, "rival@example.test", "Rival");

    // Better Auth refuses a non-member, and the attempt is not counted against the named organization.
    const foreign = await rival.client.call<{ code: string }>(
      "/api/auth/organization/invite-member",
      { email: "guest@example.test", role: "editor", organizationId: acme.organizationId },
    );
    expect(foreign.status).toBe(400);
    expect(foreign.json.code).toBe("ORGANIZATION_NOT_FOUND");
    expect(await counters("invite:")).toEqual([]);

    // The control: an invitation from a member is counted.
    const own = await acme.client.call("/api/auth/organization/invite-member", {
      email: "guest@example.test",
      role: "editor",
    });
    expect(own.status).toBe(200);
    expect(await counters("invite:")).toEqual([{ key: `invite:${acme.organizationId}`, count: 1 }]);
  });
});

describe("the invitation budgets an organization's deletion does not reset", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  const invite = (client: RealAuthClient, email: string, organizationId?: string) =>
    client.call<{ code: string }>("/api/auth/organization/invite-member", {
      email,
      role: "editor",
      ...(organizationId ? { organizationId } : {}),
    });

  const create = (client: RealAuthClient, slug: string) =>
    client.call<{ id: string; code: string }>("/api/auth/organization/create", {
      name: slug,
      slug,
    });

  it("refuses an account a fourth organization in a day, though it deleted each before the next", async () => {
    // The loop: create, invite, delete, so the ten organizations an account may hold never fill.
    // The next is made before the last is deleted: an account's only organization stays.
    const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
    let organizationId = owner.organizationId;
    // Three creations: the onboarding's first organization is one of them (decision 0027), then two.
    for (let round = 1; round <= 2; round++) {
      const created = await create(owner.client, `round-${round}`);
      expect(created.status).toBe(200);
      const deleted = await owner.client.call("/api/auth/organization/delete", { organizationId });
      expect(deleted.status).toBe(200);
      organizationId = created.json.id;
    }

    const fourth = await create(owner.client, "round-four");
    expect(fourth.status).toBe(429);
    expect(fourth.json.code).toBe("RATE_LIMITED");
    expect(Number(fourth.headers.get("retry-after"))).toBeGreaterThan(0);

    // The control: another account's day is its own.
    const other = await signUpWithOrganization(app, "other@example.test", "Other");
    expect(other.organizationId).toBeTruthy();
  });

  it("refuses an inviter past their day's budget, whichever organization they invite from", async () => {
    const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
    const second = await create(owner.client, "second");
    // Ninety-nine of the day's hundred spent, fewer than two organizations' hours.
    await db.insert(throttle).values({
      key: `invite-inviter-day:${owner.userId}`,
      count: 99,
      windowStart: sql`now()`,
    });
    expect((await invite(owner.client, "last@example.test")).status).toBe(200);
    const refused = await invite(owner.client, "one-more@example.test", second.json.id);
    expect(refused.status).toBe(429);
    expect(refused.json.code).toBe("RATE_LIMITED");

    // The control: another inviter is not held by this one's day.
    const other = await signUpWithOrganization(app, "other@example.test", "Other");
    expect((await invite(other.client, "one-more@example.test")).status).toBe(200);
  });

  it("refuses a client address past its day's invitations, whichever accounts send them", async () => {
    // Accounts are minted for a mailbox each: the address is what they share.
    await spent(`invite-address-day:${ADDRESS}`);
    const { client } = await signedIn("owner@example.test");
    const created = await create(client, "acme");
    expect(created.status).toBe(200);
    const refused = await invite(client, "colleague@example.test");
    expect(refused.status).toBe(429);
    expect(refused.json.code).toBe("RATE_LIMITED");

    // The control: the same account from another address invites.
    client.headers["x-forwarded-for"] = "198.51.100.42";
    expect((await invite(client, "colleague@example.test")).status).toBe(200);
  });

  it("refuses a mailbox its eleventh invitation of the day, from one organization or many", async () => {
    const victim = "Victim@Example.test";
    const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
    // A re-invitation replaces the pending one and mails it again.
    for (let n = 0; n < 6; n++) expect((await invite(owner.client, victim)).status).toBe(200);
    const rival = await signUpWithOrganization(app, "rival@example.test", "Rival");
    for (let n = 0; n < 4; n++) expect((await invite(rival.client, victim)).status).toBe(200);

    const third = await signUpWithOrganization(app, "third@example.test", "Third");
    const refused = await invite(third.client, "victim@example.test");
    expect(refused.status).toBe(429);
    expect(refused.json.code).toBe("RATE_LIMITED");

    // The control: another mailbox is invited from the same organization.
    expect((await invite(third.client, "colleague@example.test")).status).toBe(200);
  });
});

describe("the guests' accounts per address", () => {
  let restore: () => void = () => {};
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
    restore = setSignInOptions({ anonymous: true });
  });
  afterEach(() => restore());

  it("refuses a guest's account past the address's day, and counts per address", async () => {
    await spent(`anonymous-day:${ADDRESS}`);
    const client = new RealAuthClient(app);
    client.headers["x-forwarded-for"] = ADDRESS;
    const refused = await client.call<{ code: string }>("/api/auth/sign-in/anonymous", {});
    expect(refused.status).toBe(429);
    expect(refused.json.code).toBe("RATE_LIMITED");
    expect(await db.select().from(user)).toEqual([]);

    // The control: another address opens one.
    const other = new RealAuthClient(app);
    other.headers["x-forwarded-for"] = "198.51.100.42";
    expect((await other.call("/api/auth/sign-in/anonymous", {})).status).toBe(200);
    expect(await counters("anonymous-day:198.51.100.42")).toEqual([
      { key: "anonymous-day:198.51.100.42", count: 1 },
    ]);
  });
});

describe("an email address's budget key", () => {
  it("is no hash anyone holding the address can match, and holds no part of it", () => {
    const address = "person@example.test";
    const bare = new Bun.CryptoHasher("sha256").update(address).digest("hex");
    expect(mailboxBudgetKey(address)).not.toBe(bare);
    expect(mailboxBudgetKey(address).includes("person")).toBe(false);
    expect(mailboxBudgetKey(address)).toBe(mailboxBudgetKey(address));
  });
});
