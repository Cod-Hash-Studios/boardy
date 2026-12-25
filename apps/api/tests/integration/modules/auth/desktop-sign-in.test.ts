import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { LIMITS } from "@app/types";
import { readDesktopReturn } from "@app/types/modules/auth/desktop";
import { DAY, MINUTE } from "@app/utils/time";
import { eq } from "drizzle-orm";
import { session, user, verification } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** The desktop app's sign-in by the system's browser (`docs/desktop.md`). */

const app = createTestApp();
const EMAIL = "person@example.test";

const random = () => randomBytes(32).toString("base64url");
const challengeOf = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

async function browserSignedIn(): Promise<RealAuthClient> {
  const browser = new RealAuthClient(app);
  expect((await browser.signIn(EMAIL)).status).toBe(200);
  return browser;
}

/** The person agrees in their browser: the code their browser hands the app. */
async function agreedCode(browser: RealAuthClient, verifier: string): Promise<string> {
  const state = random();
  const agreed = await browser.call<{ redirectTo: string }>("/api/auth/desktop/authorize", {
    codeChallenge: challengeOf(verifier),
    state,
  });
  expect(agreed.status).toBe(200);
  const back = readDesktopReturn(agreed.json.redirectTo);
  expect(back?.state).toBe(state);
  return back?.code ?? "";
}

const exchange = (desktop: RealAuthClient, code: string, codeVerifier: string) =>
  desktop.call("/api/auth/desktop/token", { code, codeVerifier });

const isSignedIn = async (client: RealAuthClient) =>
  (await client.call("/api/v1/me")).status === 200;

describe("the desktop app's sign-in", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });
  afterEach(() => setSystemTime());

  it("opens a session of the app's own, answering its token in the cookie alone", async () => {
    const browser = await browserSignedIn();
    const verifier = random();
    const desktop = new RealAuthClient(app);
    const signedIn = await exchange(desktop, await agreedCode(browser, verifier), verifier);
    expect(signedIn.status).toBe(200);
    expect(signedIn.json).toEqual({ signedIn: true });
    expect(await isSignedIn(desktop)).toBe(true);
    expect(await isSignedIn(browser)).toBe(true);
    expect(desktop.cookieHeader()).not.toBe(browser.cookieHeader());
  });

  it("refuses a code to whoever does not hold the verifier, and spends it", async () => {
    const browser = await browserSignedIn();
    const verifier = random();
    const code = await agreedCode(browser, verifier);
    const thief = new RealAuthClient(app);
    expect((await exchange(thief, code, random())).status).toBe(401);
    expect(await isSignedIn(thief)).toBe(false);
    expect((await exchange(new RealAuthClient(app), code, verifier)).status).toBe(401);
  });

  it("answers a code once, however many ask at the same moment", async () => {
    const browser = await browserSignedIn();
    const verifier = random();
    const code = await agreedCode(browser, verifier);
    const answers = await Promise.all(
      Array.from({ length: 4 }, () => exchange(new RealAuthClient(app), code, verifier)),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 401, 401, 401]);
  });

  it("refuses a code after its two minutes", async () => {
    const browser = await browserSignedIn();
    const verifier = random();
    const code = await agreedCode(browser, verifier);
    setSystemTime(new Date(Date.now() + LIMITS.desktopCodeMinutes * MINUTE + 1000));
    expect((await exchange(new RealAuthClient(app), code, verifier)).status).toBe(401);
  });

  it("refuses a code once the browser that agreed has signed out", async () => {
    const browser = await browserSignedIn();
    const verifier = random();
    const code = await agreedCode(browser, verifier);
    expect((await browser.call("/api/auth/sign-out", {})).status).toBe(200);
    expect((await exchange(new RealAuthClient(app), code, verifier)).status).toBe(401);
  });

  it("refuses a code of an account suspended since", async () => {
    const browser = await browserSignedIn();
    const verifier = random();
    const code = await agreedCode(browser, verifier);
    await db.update(user).set({ banned: true }).where(eq(user.email, EMAIL));
    const refused = await exchange(new RealAuthClient(app), code, verifier);
    expect(refused.status).toBe(401);
    expect(await db.select().from(session)).toHaveLength(1);
  });

  it("gives no code to a browser signed out", async () => {
    const asked = await new RealAuthClient(app).call("/api/auth/desktop/authorize", {
      codeChallenge: challengeOf(random()),
      state: random(),
    });
    expect(asked.status).toBe(401);
    expect(await db.select().from(verification)).toHaveLength(0);
  });

  it("refuses a challenge that is no SHA-256", async () => {
    const browser = await browserSignedIn();
    const asked = await browser.call("/api/auth/desktop/authorize", {
      codeChallenge: "plain",
      state: random(),
    });
    expect(asked.status).toBe(400);
  });

  it("keeps neither the code nor the account beside it", async () => {
    const browser = await browserSignedIn();
    const code = await agreedCode(browser, random());
    const [account] = await db.select({ id: user.id }).from(user);
    const kept = JSON.stringify(await db.select().from(verification));
    expect(kept).not.toContain(code);
    expect(kept).not.toContain(account?.id ?? "no account");
  });

  it("does not outlive the sign-in it came from", async () => {
    const browser = await browserSignedIn();
    const signedInAt = new Date(Date.now() - (LIMITS.sessionMaxDays - 1) * DAY);
    await db.update(session).set({ createdAt: signedInAt });
    const verifier = random();
    const desktop = new RealAuthClient(app);
    await exchange(desktop, await agreedCode(browser, verifier), verifier);
    expect(await isSignedIn(desktop)).toBe(true);
    setSystemTime(new Date(Date.now() + 2 * DAY));
    expect(await isSignedIn(desktop)).toBe(false);
  });

  it("ends the session the app held before", async () => {
    const browser = await browserSignedIn();
    const desktop = new RealAuthClient(app);
    for (const verifier of [random(), random()])
      expect((await exchange(desktop, await agreedCode(browser, verifier), verifier)).status).toBe(
        200,
      );
    // The browser's, and the app's last.
    expect(await db.select().from(session)).toHaveLength(2);
  });
});
