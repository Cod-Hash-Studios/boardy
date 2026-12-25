import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { until } from "@app/testing/wait";
import * as observability from "../../../../src/common/observability";
import { invitation } from "../../../../src/db/schema";
import * as resend from "../../../../src/integrations/resend/client";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/**
 * A refused invitation send answers 503 and leaves no invitation. A send
 * after the answer reaches the error tracker through Better Auth's logger.
 */
const app = createTestApp();
let restore: (() => void)[] = [];

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
});

afterEach(() => {
  for (const undo of restore) undo();
  restore = [];
});

/** The provider configured, refusing every send while `down` says so. */
function provider(down: { now: boolean }) {
  const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
  const send = spyOn(resend, "sendWithResend").mockImplementation(async () => {
    if (down.now) throw new Error("provider down");
    return { id: "email_1" };
  });
  const reported = spyOn(observability, "reportError");
  restore.push(
    () => configured.mockRestore(),
    () => send.mockRestore(),
    () => reported.mockRestore(),
  );
  return { send, reported };
}

describe("an email the provider refuses", () => {
  it("answers the inviter 503 for an invitation, deletes it, and invites again once the provider answers", async () => {
    const owner = await signUpWithOrganization(app, "owner@test.dev", "Acme");
    const down = { now: true };
    const { reported } = provider(down);
    const invite = () =>
      owner.client.call("/api/auth/organization/invite-member", {
        email: "guest@test.dev",
        role: "editor",
      });

    expect((await invite()).status).toBe(503);
    expect(await db.select({ id: invitation.id }).from(invitation)).toEqual([]);
    expect(reported.mock.calls.map(([message]) => message as string)).toContain(
      "an invitation's email was not sent",
    );

    down.now = false;
    expect((await invite()).status).toBe(200);
    expect(await db.select({ email: invitation.email }).from(invitation)).toEqual([
      { email: "guest@test.dev" },
    ]);
  });

  it("re-inviting an address whose new email is refused, keeps the invitation it already held", async () => {
    const owner = await signUpWithOrganization(app, "owner@test.dev", "Acme");
    const down = { now: false };
    provider(down);
    const invite = (role: string) =>
      owner.client.call("/api/auth/organization/invite-member", {
        email: "guest@test.dev",
        role,
      });
    expect((await invite("editor")).status).toBe(200);
    const held = await db
      .select({ id: invitation.id, role: invitation.role, status: invitation.status })
      .from(invitation);

    down.now = true;
    expect((await invite("admin")).status).toBe(503);
    expect(
      await db
        .select({ id: invitation.id, role: invitation.role, status: invitation.status })
        .from(invitation),
    ).toEqual(held);

    // The provider back, the new one replaces it as before.
    down.now = false;
    expect((await invite("admin")).status).toBe(200);
    const after = await db
      .select({ role: invitation.role, status: invitation.status })
      .from(invitation);
    expect(after.sort((a, b) => a.status.localeCompare(b.status))).toEqual([
      { role: "editor", status: "canceled" },
      { role: "admin", status: "pending" },
    ]);
  });

  it("refuses a re-send, which would send after the answer", async () => {
    const owner = await signUpWithOrganization(app, "owner@test.dev", "Acme");
    const answer = await owner.client.call("/api/auth/organization/invite-member", {
      email: "guest@test.dev",
      role: "editor",
      resend: true,
    });
    expect(answer.status).toBe(400);
  });

  it("reaches the tracker for a send Better Auth runs after its answer", async () => {
    const owner = await signUpWithOrganization(app, "owner@test.dev", "Acme");
    const { reported } = provider({ now: true });
    expect(
      (await owner.client.call("/api/auth/change-email", { newEmail: "moved@test.dev" })).status,
    ).toBe(200);
    await until("the failed send to be reported", () =>
      reported.mock.calls.some(
        ([message]) => String(message) === "the account library reported an error",
      ),
    );
  });
});
