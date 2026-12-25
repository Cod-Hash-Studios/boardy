import { beforeEach, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { user, verification } from "../../../../src/db/schema";
import { CLOSED_BY_HOOK, DISABLED_AUTH_PATHS } from "../../../../src/modules/auth/endpoints";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** `DISABLED_AUTH_PATHS`, each asked by the caller it would otherwise serve. */
const app = createTestApp();
const EMAIL = "claire@northwind.example";

/** A request to a closed endpoint: Better Auth answers 404 in plain text, not JSON. */
function ask(client: RealAuthClient, path: string, body?: unknown): Promise<Response> {
  return client.send(
    `/api/auth${path}`,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );
}

/** Asked by the person signed in to their own account. */
const PERSON_PATHS: [string, unknown?][] = [
  ["/email-otp/check-verification-otp", { email: EMAIL, type: "sign-in", otp: "000000" }],
  ["/email-otp/verify-email", { email: EMAIL, otp: "000000" }],
  ["/email-otp/request-password-reset", { email: EMAIL }],
  ["/forget-password/email-otp", { email: EMAIL }],
  ["/email-otp/reset-password", { email: EMAIL, otp: "000000", password: "password-1234" }],
  ["/send-verification-email", { email: EMAIL }],
  ["/sign-in/email", { email: EMAIL, password: "password-1234" }],
  ["/sign-up/email", { email: "new@northwind.example", password: "password-1234", name: "N" }],
  ["/request-password-reset", { email: EMAIL }],
  ["/reset-password", { newPassword: "password-1234", token: "token" }],
  ["/reset-password/token?callbackURL=/"],
  ["/change-password", { currentPassword: "password-1", newPassword: "password-1234" }],
  ["/verify-password", { password: "password-1234" }],
  ["/get-access-token", { providerId: "google" }],
  ["/refresh-token", { providerId: "google" }],
  ["/account-info"],
  ["/unlink-account", { providerId: "google" }],
  ["/list-accounts"],
  [
    `/expo-authorization-proxy?authorizationURL=${encodeURIComponent("https://accounts.google.com/o/oauth2/v2/auth?state=s")}`,
  ],
  ["/list-sessions"],
  ["/update-session", {}],
  ["/revoke-session", { token: "token" }],
  ["/revoke-sessions", {}],
  ["/revoke-other-sessions", {}],
  ["/organization/check-slug", { slug: "northwind" }],
  ["/organization/get-organization"],
  ["/organization/get-active-member"],
  ["/organization/get-active-member-role"],
  ["/organization/list-members"],
  ["/organization/list-invitations"],
  ["/organization/has-permission", { permissions: { member: ["create"] } }],
  ["/organization/update", { data: { name: "Renamed" } }],
  ["/ok"],
];

/** Asked by a platform admin about the person whose id they are given. */
const ADMIN_PATHS: [string, (userId: string) => { path: string; body?: unknown }][] = [
  [
    "/admin/update-user",
    (userId) => ({
      path: "/admin/update-user",
      body: { userId, data: { email: "taken@elsewhere.example" } },
    }),
  ],
  [
    "/admin/create-user",
    () => ({
      path: "/admin/create-user",
      body: { email: "n@northwind.example", password: "password-1234", name: "N" },
    }),
  ],
  [
    "/admin/set-user-password",
    (userId) => ({
      path: "/admin/set-user-password",
      body: { userId, newPassword: "password-1234" },
    }),
  ],
  ["/admin/get-user", (userId) => ({ path: `/admin/get-user?id=${userId}` })],
  [
    "/admin/list-user-sessions",
    (userId) => ({ path: "/admin/list-user-sessions", body: { userId } }),
  ],
  [
    "/admin/revoke-user-session",
    () => ({ path: "/admin/revoke-user-session", body: { sessionToken: "token" } }),
  ],
  [
    "/admin/revoke-user-sessions",
    (userId) => ({ path: "/admin/revoke-user-sessions", body: { userId } }),
  ],
  [
    "/admin/has-permission",
    (userId) => ({
      path: "/admin/has-permission",
      body: { userId, permissions: { user: ["list"] } },
    }),
  ],
];

describe("the endpoints no screen calls", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  for (const [path, body] of PERSON_PATHS) {
    it(`answers 404 to ${path.split("?")[0]}`, async () => {
      const { client, userId } = await signUpWithOrganization(app, EMAIL, "Northwind");
      expect((await ask(client, path, body)).status).toBe(404);
      // The account is as it was, and still signed in.
      const [row] = await db.select().from(user).where(eq(user.id, userId));
      expect(row?.email).toBe(EMAIL);
      expect((await client.call("/api/v1/me")).status).toBe(200);
    });
  }

  for (const [name, request] of ADMIN_PATHS) {
    it(`answers 404 to a platform admin on ${name}`, async () => {
      const { client, userId } = await signUpWithOrganization(app, EMAIL, "Northwind");
      const operator = new RealAuthClient(app);
      expect((await operator.signIn("operator@example.test")).status).toBe(200);
      const { path, body } = request(userId);
      expect((await ask(operator, path, body)).status).toBe(404);
      // Nothing changed: the address, the sessions and the accounts are the person's.
      const [row] = await db.select().from(user).where(eq(user.id, userId));
      expect(row?.email).toBe(EMAIL);
      expect((await client.call("/api/v1/me")).status).toBe(200);
      expect(await db.select().from(user).where(eq(user.email, "n@northwind.example"))).toEqual([]);
    });
  }

  it("sends a code for a sign-in alone, which is the one flow a code opens", async () => {
    // A closed flow a code would open is reached through the open endpoint's `type`.
    const { client } = await signUpWithOrganization(app, EMAIL, "Northwind");
    const before = await db.select().from(verification);
    for (const type of ["email-verification", "forget-password", "change-email"]) {
      const refused = await client.call<{ code?: string }>(
        "/api/auth/email-otp/send-verification-otp",
        { email: EMAIL, type },
      );
      expect(refused.status, type).toBe(400);
      expect(refused.json.code, type).toBe("VALIDATION_ERROR");
    }
    expect(await db.select().from(verification)).toEqual(before);
  });

  it("are each asked above", () => {
    // Every closed endpoint is proven closed here, by the caller it would serve.
    const asked = [
      ...PERSON_PATHS.map(([path]) =>
        path.startsWith("/reset-password/") ? "/reset-password/:token" : path.split("?")[0],
      ),
      ...ADMIN_PATHS.map(([name]) => name),
    ];
    expect(
      [...DISABLED_AUTH_PATHS, ...CLOSED_BY_HOOK].filter((path) => !asked.includes(path)),
    ).toEqual([]);
  });

  it("answers no sign-in with Apple without its token: no redirect, no exchange", async () => {
    // Apple is mounted for the native app's token alone (decision 0021).
    const answer = await ask(new RealAuthClient(app), "/sign-in/social", {
      provider: "apple",
      callbackURL: "/",
    });
    expect(answer.status).toBe(404);
    expect(await db.select().from(user)).toEqual([]);
  });

  it("answers no Google redirect while its web client has no secret", async () => {
    // `.env.test` names Google's clients for the phones' tokens alone.
    const answer = await ask(new RealAuthClient(app), "/sign-in/social", {
      provider: "google",
      callbackURL: "/",
    });
    expect(answer.status).toBe(404);
  });

  it("still answers what the screens call", async () => {
    // The control: closing too much would still pass every 404 above.
    const { client, organizationId } = await signUpWithOrganization(app, EMAIL, "Northwind");
    expect((await client.call("/api/auth/get-session")).status).toBe(200);
    expect((await client.call("/api/auth/update-user", { locale: "en" })).status).toBe(200);
    expect((await client.call("/api/auth/organization/list")).status).toBe(200);
    expect(
      (
        await client.call(
          `/api/auth/organization/get-full-organization?organizationId=${organizationId}`,
        )
      ).status,
    ).toBe(200);
    const operator = new RealAuthClient(app);
    await operator.signIn("operator@example.test");
    expect((await operator.call("/api/auth/admin/list-users?limit=10")).status).toBe(200);
  });
});
