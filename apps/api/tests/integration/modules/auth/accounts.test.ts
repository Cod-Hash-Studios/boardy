import { beforeEach, describe, expect, it } from "bun:test";
import { type ApiResponse, DEFAULT_LOCALE, LOCALES } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { decryptOAuthToken, setTokenUtil } from "better-auth/oauth2";
import { eq } from "drizzle-orm";
import { user } from "../../../../src/db/schema";
import { auth } from "../../../../src/modules/auth/config";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

const app = createTestApp();

/** `ADMIN_EMAILS` in `apps/api/.env.test`. */
const OPERATOR = "operator@example.test";

describe("account creation", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("makes an operator address a platform admin when it signs up with a code", async () => {
    const client = new RealAuthClient(app);
    expect((await client.signIn(OPERATOR)).status).toBe(200);
    const me = await client.call<ApiResponse<UserProfileDTO>>("/api/v1/me");
    expect(me.json.data.role).toBe("admin");
  });

  it("does not make an operator address admin while the address is unproven", async () => {
    // As a Google sign-up with `email_verified: false` creates it, through the same hook.
    const context = await auth.$context;
    const created = await context.internalAdapter.createUser(
      { email: OPERATOR, emailVerified: false, name: "" },
      { method: "oauth", oauth: { providerId: "google" } },
    );
    const [row] = await db.select({ role: user.role }).from(user).where(eq(user.id, created.id));
    expect(row?.role).toBe("user");
  });
});

/**
 * Until the person chooses, emails use the sign-up page's language. The web
 * proxy forwards `Referer`, the `NEXT_LOCALE` cookie and `Accept-Language`.
 */
describe("the language of a new account", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  async function localeAfterSignUp(headers: Record<string, string>) {
    const client = new RealAuthClient(app);
    Object.assign(client.headers, headers);
    expect((await client.signIn("person@example.test")).status).toBe(200);
    return (await client.call<ApiResponse<UserProfileDTO>>("/api/v1/me")).json.data.locale;
  }

  it("is the language of the page the sign-up came from", async () => {
    // An English page in a French browser: the page is what the person reads.
    expect(
      await localeAfterSignUp({
        referer: "http://localhost:3000/en/login",
        "accept-language": "fr-FR,fr;q=0.9",
      }),
    ).toBe("en");
  });

  it("is the locale the site remembered, when the page does not say", async () => {
    expect(await localeAfterSignUp({ cookie: "NEXT_LOCALE=en", "accept-language": "fr-FR" })).toBe(
      "en",
    );
  });

  it("is the browser's language, when nothing else says", async () => {
    // A language other than the default, which would pass without the header.
    const other = LOCALES.find((locale) => locale !== DEFAULT_LOCALE);
    if (!other) throw new Error("No locale but the default to tell apart from it.");
    expect(await localeAfterSignUp({ "accept-language": `${other};q=0.9` })).toBe(other);
  });

  it("is the configured default, when nothing names a supported language", async () => {
    // `DEFAULT_EMAIL_LOCALE`, unset in `apps/api/.env.test`, defaults to `DEFAULT_LOCALE`.
    expect(await localeAfterSignUp({ "accept-language": "de-DE" })).toBe(DEFAULT_LOCALE);
  });
});

/** Encrypted with the app secret, so reading the table alone opens no Google account. */
describe("a Google account's tokens", () => {
  it("are stored encrypted, and read back as they were", async () => {
    // The generic `AuthContext` does not name these plugins. The helpers read only options and secret.
    const context = (await auth.$context) as unknown as Parameters<typeof setTokenUtil>[1];
    const token = "ya29.a0-google-access-token";
    const stored = await setTokenUtil(token, context);
    expect(stored).not.toBe(token);
    expect(stored).not.toContain(token);
    expect(await decryptOAuthToken(stored as string, context)).toBe(token);
  });
});
