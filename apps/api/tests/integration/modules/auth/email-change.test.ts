import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { until } from "@app/testing/wait";
import { eq } from "drizzle-orm";
import { env } from "../../../../src/config/env";
import { session, user } from "../../../../src/db/schema";
import * as resend from "../../../../src/integrations/resend/client";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/**
 * The address held confirms the change first, then the new one proves
 * itself. Neither an open session nor a mailbox alone is enough.
 */
const app = createTestApp();
const OLD = "claire@northwind.dev";
const NEW = "claire@northwind-group.dev";

/** The emails logged while `run` ran: without a mail key, each is logged with its link. */
async function mailedDuring(run: () => Promise<unknown>): Promise<{ to: string; url: string }[]> {
  const lines: string[] = [];
  const spy = spyOn(console, "log").mockImplementation((line: unknown) => {
    lines.push(String(line));
  });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return lines
    .filter((line) => line.startsWith("[email:dev]"))
    .map((line) => ({
      to: /to=(\S+)/.exec(line)?.[1] ?? "",
      url: /url=(\S+)/.exec(line)?.[1] ?? "",
    }));
}

const addressOf = async (id: string) =>
  (await db.select({ email: user.email }).from(user).where(eq(user.id, id)))[0]?.email;

const sessionsOf = async (userId: string) =>
  (await db.select({ id: session.id }).from(session).where(eq(session.userId, userId)))
    .map((row) => row.id)
    .sort();

/** The path and query of an emailed link, as the web proxy hands it to the API. */
function pathOf(url: string | undefined): string {
  const link = new URL(url ?? "");
  return `${link.pathname}${link.search}`;
}

describe("a change of address", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("is confirmed from the address held, then proven by the new one, and changes nothing before", async () => {
    const { client, userId } = await signUpWithOrganization(app, OLD, "Northwind");

    const asked = await mailedDuring(async () => {
      expect((await client.call("/api/auth/change-email", { newEmail: NEW })).status).toBe(200);
    });
    // The address held is asked first; the new one hears nothing yet.
    expect(asked.map((mail) => mail.to)).toEqual([OLD]);
    expect(await addressOf(userId)).toBe(OLD);

    const proven = await mailedDuring(async () => {
      const followed = await client.send(pathOf(asked[0]?.url));
      // Back where the change was asked, told it is confirmed, not done.
      expect(followed.status).toBe(302);
      expect(followed.headers.get("location")).toBe("/?emailChange=confirmed");
    });
    // Confirmed: the new address is asked to prove itself, and still nothing changed.
    expect(proven.map((mail) => mail.to)).toEqual([NEW]);
    expect(await addressOf(userId)).toBe(OLD);

    const done = await client.send(pathOf(proven[0]?.url));
    expect(done.status).toBe(302);
    expect(done.headers.get("location")).toBe("/");
    expect(await addressOf(userId)).toBe(NEW);
  });

  it("is not completed by a browser signed out, which it signs into nobody's account", async () => {
    // Login CSRF: followed signed out, the forwarded link would sign the
    // victim's browser into the asker's account.
    const { client, userId } = await signUpWithOrganization(app, OLD, "Northwind");
    const asked = await mailedDuring(() =>
      client.call("/api/auth/change-email", { newEmail: NEW }),
    );
    const proven = await mailedDuring(() => client.send(pathOf(asked[0]?.url)));
    const sessionsBefore = await sessionsOf(userId);

    const victim = new RealAuthClient(app);
    const followed = await victim.send(pathOf(proven[0]?.url));
    // Back where the link leads, told to sign in first; nothing signed in.
    expect(followed.status).toBe(302);
    expect(followed.headers.get("location")).toBe("/?error=UNAUTHORIZED");
    expect(victim.cookieHeader()).not.toContain(env.sessionCookieName);
    expect(await sessionsOf(userId)).toEqual(sessionsBefore);
    expect(await addressOf(userId)).toBe(OLD);

    // Without a page to go back to, the refusal is an answer.
    const bare = new URL(proven[0]?.url ?? "");
    bare.searchParams.delete("callbackURL");
    const answered = await new RealAuthClient(app).call<{ code: string }>(
      `${bare.pathname}${bare.search}`,
    );
    expect(answered.status).toBe(401);
    expect(answered.json.code).toBe("UNAUTHORIZED");
    expect(await addressOf(userId)).toBe(OLD);
  });

  it("ends every other session of the account once it completes", async () => {
    // A stolen cookie or a forgotten device must not outlive the old address.
    const { client, userId } = await signUpWithOrganization(app, OLD, "Northwind");
    const elsewhere = new RealAuthClient(app);
    expect((await elsewhere.signIn(OLD)).status).toBe(200);
    expect((await elsewhere.call("/api/v1/me")).status).toBe(200);

    const asked = await mailedDuring(() =>
      client.call("/api/auth/change-email", { newEmail: NEW }),
    );
    const proven = await mailedDuring(() => client.send(pathOf(asked[0]?.url)));
    // Confirming alone changes nothing yet, so it ends nothing yet.
    expect((await elsewhere.call("/api/v1/me")).status).toBe(200);
    expect((await client.send(pathOf(proven[0]?.url))).status).toBe(302);

    expect(await addressOf(userId)).toBe(NEW);
    expect((await elsewhere.call("/api/v1/me")).status).toBe(401);
    expect((await client.call("/api/v1/me")).status).toBe(200);
    expect(await sessionsOf(userId)).toHaveLength(1);
  });

  it("is completed once the person signs in and opens the link again", async () => {
    const { client, userId } = await signUpWithOrganization(app, OLD, "Northwind");
    const asked = await mailedDuring(() =>
      client.call("/api/auth/change-email", { newEmail: NEW }),
    );
    const proven = await mailedDuring(() => client.send(pathOf(asked[0]?.url)));

    // Opened on another device, signed out first, then signed in there.
    const phone = new RealAuthClient(app);
    expect((await phone.send(pathOf(proven[0]?.url))).status).toBe(302);
    expect((await phone.signIn(OLD)).status).toBe(200);
    expect((await phone.send(pathOf(proven[0]?.url))).status).toBeLessThan(400);
    expect(await addressOf(userId)).toBe(NEW);
  });

  it("is not completed in a browser signed into another account", async () => {
    const { client, userId } = await signUpWithOrganization(app, OLD, "Northwind");
    const asked = await mailedDuring(() =>
      client.call("/api/auth/change-email", { newEmail: NEW }),
    );
    const proven = await mailedDuring(() => client.send(pathOf(asked[0]?.url)));

    const other = new RealAuthClient(app);
    expect((await other.signIn("paul@acme.example")).status).toBe(200);
    const followed = await other.send(pathOf(proven[0]?.url));
    expect(followed.headers.get("location")).toBe("/?error=UNAUTHORIZED");
    expect(await addressOf(userId)).toBe(OLD);
  });

  it("answers the same for an address someone else holds, and writes to nobody about it", async () => {
    const { client, userId } = await signUpWithOrganization(app, OLD, "Northwind");
    await signUpWithOrganization(app, "paul@acme.example", "Acme");
    const mailed = await mailedDuring(async () => {
      // Not told that the address is taken: asking does not say who has an account.
      const answer = await client.call("/api/auth/change-email", { newEmail: "paul@acme.example" });
      expect(answer.status).toBe(200);
    });
    expect(mailed.filter((mail) => mail.to === "paul@acme.example")).toEqual([]);
    expect(await addressOf(userId)).toBe(OLD);
  });

  /**
   * Better Auth sends nothing for a taken address, so waiting for the
   * provider would tell which addresses hold an account. The provider here
   * never answers.
   */
  it("answers a taken and a free address alike, before the mail provider answers", async () => {
    const { client } = await signUpWithOrganization(app, OLD, "Northwind");
    await signUpWithOrganization(app, "paul@acme.example", "Acme");
    const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
    const send = spyOn(resend, "sendWithResend").mockImplementation(() => new Promise(() => {}));
    try {
      const taken = await client.call("/api/auth/change-email", { newEmail: "paul@acme.example" });
      const free = await client.call("/api/auth/change-email", { newEmail: NEW });
      expect({ status: free.status, json: free.json }).toEqual({
        status: taken.status,
        json: taken.json,
      });
      expect(free.status).toBe(200);
      // The confirmation of the free one alone is handed to the provider, after the answer.
      await until("the confirmation to be sent", () => send.mock.calls.length > 0);
      expect(send.mock.calls.map(([message]) => message.to)).toEqual([OLD]);
    } finally {
      configured.mockRestore();
      send.mockRestore();
    }
  });

  it("is refused while the address held is unproven, which could not confirm it", async () => {
    // An unverified address, as an unvouched Google sign-up leaves: Better
    // Auth would skip the confirmation and mail the new address at once.
    const { client, userId } = await signUpWithOrganization(app, OLD, "Northwind");
    await db.update(user).set({ emailVerified: false }).where(eq(user.id, userId));

    const mailed = await mailedDuring(async () => {
      const refused = await client.call<{ code: string; message: string }>(
        "/api/auth/change-email",
        { newEmail: NEW },
      );
      expect(refused.status).toBe(403);
      expect(refused.json).toMatchObject({
        code: "EMAIL_NOT_VERIFIED",
        message: "Prove the address held first: sign in with a code sent to it",
      });
    });
    expect(mailed).toEqual([]);
    expect(await addressOf(userId)).toBe(OLD);
  });
});
