import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setSystemTime,
} from "bun:test";
import { DAY } from "@app/utils/time";
import { eq } from "drizzle-orm";
import fc from "fast-check";
import { account, auditLog, member, organization, session, user } from "../../../../src/db/schema";
import { setSignInOptions } from "../../../../src/modules/auth/sign-in-options";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import {
  appleClaims,
  googleClaims,
  type KeySet,
  type SigningKey,
  serveKeys,
  sign,
  signingKey,
  useKeys,
} from "../../../helpers/id-tokens";
import { securityEventsDuring } from "../../../helpers/logs";
import { RealAuthClient, signUpWithOrganization, testOtp } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** The guest account: a link by code, Google or Apple keeps its id and every row. */
const app = createTestApp();
const NONCE = "raw-nonce-0123456789";
const ADDRESS = "claire@northwind.example";

let key: SigningKey;
let keys: KeySet;
let restoreKeys: () => void = () => {};
let restoreOptions: () => void = () => {};

beforeAll(async () => {
  key = await signingKey("key-1");
  keys = serveKeys([key]);
});
afterAll(() => keys.peer.stop());

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
  restoreKeys = useKeys({ google: keys.url, apple: keys.url });
  restoreOptions = setSignInOptions({ anonymous: true });
});
afterEach(() => {
  restoreOptions();
  restoreKeys();
  setSystemTime();
});

interface Guest {
  client: RealAuthClient;
  userId: string;
  organizationId: string;
}

/** A guest with what onboarding leaves: an organization of its own, and its audit entry. */
async function guest(name = "Guest Co"): Promise<Guest> {
  const client = new RealAuthClient(app);
  const opened = await client.call("/api/auth/sign-in/anonymous", {});
  expect(opened.status).toBe(200);
  const created = await client.call<{ id: string }>("/api/auth/organization/create", {
    name,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  });
  expect(created.status).toBe(200);
  const me = await client.call<{ data: { id: string } }>("/api/v1/me");
  return { client, userId: me.json.data.id, organizationId: created.json.id };
}

const userRow = async (id: string) => (await db.select().from(user).where(eq(user.id, id)))[0];

/** The guest's account kept whole: its id, its membership, its organization's audit entries naming it. */
async function expectKept(g: Guest): Promise<void> {
  expect(
    await db
      .select({ userId: member.userId })
      .from(member)
      .where(eq(member.organizationId, g.organizationId)),
  ).toEqual([{ userId: g.userId }]);
  const entries = await db
    .select({ actorId: auditLog.actorId })
    .from(auditLog)
    .where(eq(auditLog.organizationId, g.organizationId));
  expect(entries.length).toBeGreaterThan(0);
  expect(entries.every((entry) => entry.actorId === g.userId)).toBe(true);
}

async function linkByCode(client: RealAuthClient, newEmail = ADDRESS) {
  const asked = await client.call("/api/auth/email-otp/request-email-change", { newEmail });
  const changed = await client.call<{ code?: string }>("/api/auth/email-otp/change-email", {
    newEmail,
    otp: testOtp(),
  });
  return { asked, changed };
}

function linkByToken(client: RealAuthClient, provider: "google" | "apple", token: string) {
  return client.call<{ code?: string }>("/api/auth/link-social", {
    provider,
    idToken: { token, nonce: NONCE },
  });
}

describe("a guest's account", () => {
  it("opens without an address and acts in its own organization", async () => {
    const g = await guest();
    const row = await userRow(g.userId);
    expect(row?.isAnonymous).toBe(true);
    expect(row?.email.endsWith(".invalid")).toBe(true);
    expect(row?.emailVerified).toBe(false);
    const own = await g.client.call<{ data: { id: string } }>("/api/v1/organization");
    expect(own.status).toBe(200);
    expect(own.json.data.id).toBe(g.organizationId);
  });

  it("is linked by a code, keeping its id and its rows", async () => {
    const g = await guest();
    const { asked, changed } = await linkByCode(g.client);
    expect(asked.status).toBe(200);
    expect(changed.status).toBe(200);
    const row = await userRow(g.userId);
    expect(row?.email).toBe(ADDRESS);
    expect(row?.emailVerified).toBe(true);
    expect(row?.isAnonymous).toBe(false);
    await expectKept(g);
    // Signed in again by that address, from another phone: the same account.
    const again = new RealAuthClient(app);
    expect((await again.signIn(ADDRESS)).status).toBe(200);
    const me = await again.call<{ data: { id: string } }>("/api/v1/me");
    expect(me.json.data.id).toBe(g.userId);
  });

  it("is linked by Google, keeping its id and its rows", async () => {
    const g = await guest();
    const linked = await linkByToken(
      g.client,
      "google",
      await sign(key, await googleClaims("ios", NONCE)),
    );
    expect(linked.status).toBe(200);
    const row = await userRow(g.userId);
    expect(row?.email).toBe("claire@gmail.example");
    expect(row?.emailVerified).toBe(true);
    expect(row?.isAnonymous).toBe(false);
    expect(row?.name).toBe("Claire Martin");
    expect(
      await db
        .select({
          userId: account.userId,
          providerId: account.providerId,
          accountId: account.accountId,
        })
        .from(account),
    ).toEqual([{ userId: g.userId, providerId: "google", accountId: "google-sub-1" }]);
    await expectKept(g);
    const again = new RealAuthClient(app);
    const signedIn = await again.call("/api/auth/sign-in/social", {
      provider: "google",
      idToken: { token: await sign(key, await googleClaims("android", NONCE)), nonce: NONCE },
    });
    expect(signedIn.status).toBe(200);
    expect((await again.call<{ data: { id: string } }>("/api/v1/me")).json.data.id).toBe(g.userId);
  });

  it("is linked by Apple, keeping its id and its rows", async () => {
    const g = await guest();
    const linked = await linkByToken(g.client, "apple", await sign(key, await appleClaims(NONCE)));
    expect(linked.status).toBe(200);
    const row = await userRow(g.userId);
    expect(row?.email).toBe("claire@privaterelay.appleid.example");
    expect(row?.isAnonymous).toBe(false);
    await expectKept(g);
  });

  it("keeps the name Apple gives on its first authorization alone, posted beside the token", async () => {
    const g = await guest();
    const linked = await g.client.call("/api/auth/link-social", {
      provider: "apple",
      idToken: {
        token: await sign(key, await appleClaims(NONCE)),
        nonce: NONCE,
        user: { name: { firstName: "Claire", lastName: "Martin" } },
      },
    });
    expect(linked.status).toBe(200);
    expect((await userRow(g.userId))?.name).toBe("Claire Martin");
  });

  it("refuses a name past its bound, posted beside the token", async () => {
    const g = await guest();
    const refused = await g.client.call<{ code?: string }>("/api/auth/link-social", {
      provider: "apple",
      idToken: {
        token: await sign(key, await appleClaims(NONCE)),
        nonce: NONCE,
        user: { name: { firstName: "C".repeat(200), lastName: "M" } },
      },
    });
    expect(refused.status).toBe(400);
    expect(refused.json.code).toBe("VALIDATION_ERROR");
    expect((await userRow(g.userId))?.isAnonymous).toBe(true);
  });

  it("refuses a link to a sub another account holds, the guest unchanged", async () => {
    const first = await guest("First Co");
    expect(
      (await linkByToken(first.client, "google", await sign(key, await googleClaims("ios", NONCE))))
        .status,
    ).toBe(200);
    const second = await guest("Second Co");
    const refused = await linkByToken(
      second.client,
      "google",
      await sign(key, await googleClaims("ios", NONCE, { email: "other@gmail.example" })),
    );
    expect(refused.status).toBe(409);
    expect(refused.json.code).toBe("ACCOUNT_EXISTS");
    expect((await userRow(second.userId))?.isAnonymous).toBe(true);
  });

  it("refuses a link to an address another account holds, the guest unchanged", async () => {
    await signUpWithOrganization(app, "claire@gmail.example", "Northwind");
    const g = await guest();
    const refused = await linkByToken(
      g.client,
      "google",
      await sign(key, await googleClaims("ios", NONCE)),
    );
    expect(refused.status).toBe(409);
    expect(refused.json.code).toBe("ACCOUNT_EXISTS");
    expect((await userRow(g.userId))?.isAnonymous).toBe(true);
    expect(await db.select().from(account)).toEqual([]);
  });

  it("refuses a link by token to an address no one proved", async () => {
    const g = await guest();
    const refused = await linkByToken(
      g.client,
      "google",
      await sign(key, await googleClaims("ios", NONCE, { email_verified: false })),
    );
    expect(refused.status).toBe(401);
    expect((await userRow(g.userId))?.isAnonymous).toBe(true);
  });

  it("sends no code to an address an account holds, and links nothing", async () => {
    await signUpWithOrganization(app, ADDRESS, "Northwind");
    const g = await guest();
    const { asked, changed } = await linkByCode(g.client);
    // No oracle: the request answers as for any address.
    expect(asked.status).toBe(200);
    expect(changed.status).toBe(400);
    expect((await userRow(g.userId))?.isAnonymous).toBe(true);
  });

  it("records the link, by its id, never the address", async () => {
    const g = await guest();
    const { events, lines } = await securityEventsDuring(async () => {
      await linkByToken(g.client, "apple", await sign(key, await appleClaims(NONCE)));
    });
    expect(events.map((event) => [event.event, event.userId, event.method])).toEqual([
      ["auth.account_linked", g.userId, "apple"],
    ]);
    expect(lines.join("\n")).not.toContain("privaterelay");
    const second = await guest("Second Co");
    const byCode = await securityEventsDuring(() => linkByCode(second.client));
    expect(byCode.events.map((event) => [event.event, event.path])).toContainEqual([
      "auth.email_changed",
      "/email-otp/change-email",
    ]);
  });

  it("records a guest's account opened", async () => {
    const { events } = await securityEventsDuring(() =>
      new RealAuthClient(app).call("/api/auth/sign-in/anonymous", {}),
    );
    expect(events.map((event) => event.event)).toEqual(["auth.anonymous_created"]);
  });

  const REFUSED_TO_A_GUEST: [string, (g: Guest) => unknown][] = [
    ["/sign-in/email-otp", () => ({ email: ADDRESS, otp: testOtp() })],
    ["/email-otp/send-verification-otp", () => ({ email: ADDRESS, type: "sign-in" })],
    ["/sign-in/social", () => ({ provider: "google", callbackURL: "/" })],
    ["/sign-in/anonymous", () => ({})],
    [
      "/organization/invite-member",
      (g) => ({ email: "bob@northwind.example", role: "editor", organizationId: g.organizationId }),
    ],
    ["/change-email", () => ({ newEmail: ADDRESS })],
    ["/delete-user", () => ({})],
  ];
  for (const [path, body] of REFUSED_TO_A_GUEST) {
    it(`refuses ${path} to a guest, which stays as it was`, async () => {
      const g = await guest();
      const refused = await g.client.call<{ code?: string }>(`/api/auth${path}`, body(g));
      expect(refused.status).toBe(403);
      expect(refused.json.code).toBe("FORBIDDEN");
      expect((await userRow(g.userId))?.isAnonymous).toBe(true);
      expect((await g.client.call("/api/v1/me")).status).toBe(200);
    });
  }

  it("answers a person's link or guest deletion as closed", async () => {
    const { client } = await signUpWithOrganization(app, ADDRESS, "Northwind");
    for (const [path, body] of [
      ["/email-otp/request-email-change", { newEmail: "other@northwind.example" }],
      ["/email-otp/change-email", { newEmail: "other@northwind.example", otp: testOtp() }],
      ["/link-social", { provider: "google", idToken: { token: "t", nonce: NONCE } }],
      ["/delete-anonymous-user", {}],
    ] as const) {
      const answer = await client.send(`/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(answer.status, path).toBe(404);
    }
    expect((await db.select().from(user))[0]?.email).toBe(ADDRESS);
  });

  it("answers a guest's link by a redirect as closed", async () => {
    const g = await guest();
    const answer = await g.client.send("/api/auth/link-social", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "google", callbackURL: "/" }),
    });
    expect(answer.status).toBe(404);
  });

  it("refuses the placeholder domain however it is written", async () => {
    const placeholder = (await userRow((await guest()).userId))?.email ?? "";
    const domain = placeholder.slice(placeholder.indexOf("@") + 1);
    const spelled = fc
      .tuple(
        fc.constantFrom("temp", "claire", "a.b"),
        fc.constantFrom("", "+tag"),
        fc.constantFrom("", "mail.", "x.y."),
        fc.array(fc.boolean(), { minLength: domain.length, maxLength: domain.length }),
        fc.constantFrom("", "."),
      )
      .map(([local, tag, sub, upper, dot]) => {
        const cased = [...domain].map((c, i) => (upper[i] ? c.toUpperCase() : c)).join("");
        return `${local}${tag}@${sub}${cased}${dot}`;
      });
    const signedOut = new RealAuthClient(app);
    const g = await guest("Second Co");
    let run = 0;
    await fc.assert(
      fc.asyncProperty(spelled, async (email) => {
        // A client address per run: the per-address budget is not what refuses.
        run += 1;
        signedOut.headers["x-forwarded-for"] = `198.51.100.${run}`;
        g.client.headers["x-forwarded-for"] = `203.0.113.${run}`;
        const send = await signedOut.call<{ code?: string }>(
          "/api/auth/email-otp/send-verification-otp",
          { email, type: "sign-in" },
        );
        const change = await g.client.call<{ code?: string }>(
          "/api/auth/email-otp/request-email-change",
          { newEmail: email },
        );
        return send.status === 400 && change.status === 400;
      }),
      { seed: 20261121, numRuns: 25 },
    );
  });

  it("stays anonymous through every other write of its account", async () => {
    const g = await guest();
    expect((await g.client.call("/api/auth/update-user", { locale: "en" })).status).toBe(200);
    const me = await g.client.call<{ data: { revision: number } }>("/api/v1/me");
    expect(
      (await g.client.patch("/api/v1/me", { name: "Renamed Guest" }, me.json.data.revision)).status,
    ).toBe(200);
    const operator = new RealAuthClient(app);
    await operator.signIn("operator@example.test");
    expect(
      (await operator.call("/api/auth/admin/set-role", { userId: g.userId, role: "user" })).status,
    ).toBe(200);
    expect((await userRow(g.userId))?.isAnonymous).toBe(true);
  });

  it("is deleted whole by its own request", async () => {
    const g = await guest();
    const deleted = await g.client.call<{ success: boolean }>(
      "/api/auth/delete-anonymous-user",
      {},
    );
    expect(deleted.status).toBe(200);
    expect(deleted.json.success).toBe(true);
    expect(await userRow(g.userId)).toBeUndefined();
    const [org] = await db
      .select({ deletedAt: organization.deletedAt })
      .from(organization)
      .where(eq(organization.id, g.organizationId));
    expect(org?.deletedAt).not.toBeNull();
    expect((await g.client.call("/api/v1/me")).status).toBe(401);
  });

  it("keeps its account past the thirty days a person's session lives, while used", async () => {
    const start = Date.now();
    const g = await guest();
    for (let day = 5; day <= 35; day += 5) {
      setSystemTime(new Date(start + day * DAY));
      expect((await g.client.call("/api/v1/me")).status, `day ${day}`).toBe(200);
    }
    expect((await userRow(g.userId))?.isAnonymous).toBe(true);
    expect(await db.select().from(session).where(eq(session.userId, g.userId))).toHaveLength(1);
  });

  it("is reached by no other guest, nor reaches them", async () => {
    const a = await guest("First Co");
    const b = await guest("Second Co");
    const foreign = await b.client.call<{ code?: string }>(
      `/api/auth/organization/get-full-organization?organizationId=${a.organizationId}`,
    );
    expect(foreign.status).toBe(400);
    expect(foreign.json.code).toBe("ORGANIZATION_NOT_FOUND");
    // `/api/v1` reads the guest's own organization alone.
    expect(
      (await b.client.call<{ data: { id: string } }>("/api/v1/organization")).json.data.id,
    ).toBe(b.organizationId);
    const person = await signUpWithOrganization(app, ADDRESS, "Northwind");
    expect(
      (
        await person.client.call<{ code?: string }>(
          `/api/auth/organization/get-full-organization?organizationId=${b.organizationId}`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await b.client.call<{ code?: string }>(
          `/api/auth/organization/get-full-organization?organizationId=${person.organizationId}`,
        )
      ).status,
    ).toBe(400);
  });

  it("is untouched by a sign-in by token posted without its cookie, as the Expo client posts one", async () => {
    const g = await guest();
    // `@better-auth/expo` sends the cookie only to `/link-social`, so here the server sees nobody.
    const fresh = new RealAuthClient(app);
    const signedIn = await fresh.call("/api/auth/sign-in/social", {
      provider: "google",
      idToken: { token: await sign(key, await googleClaims("ios", NONCE)), nonce: NONCE },
    });
    expect(signedIn.status).toBe(200);
    expect((await fresh.call<{ data: { id: string } }>("/api/v1/me")).json.data.id).not.toBe(
      g.userId,
    );
    expect((await userRow(g.userId))?.isAnonymous).toBe(true);
    await expectKept(g);
    expect((await g.client.call("/api/v1/me")).status).toBe(200);
  });
});

describe("the guest's account, switched off", () => {
  it("answers every guest path 404", async () => {
    restoreOptions();
    restoreOptions = setSignInOptions({ anonymous: false });
    const client = new RealAuthClient(app);
    for (const path of ["/sign-in/anonymous", "/delete-anonymous-user"]) {
      const answer = await client.send(`/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(answer.status, path).toBe(404);
    }
    expect(await db.select().from(user)).toEqual([]);
  });
});
