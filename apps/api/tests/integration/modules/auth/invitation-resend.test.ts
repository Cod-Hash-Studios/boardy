import { afterEach, beforeEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { LIMITS } from "@app/types";
import { HOUR } from "@app/utils/time";
import { and, eq, sql } from "drizzle-orm";
import { auditLog, invitation } from "../../../../src/db/schema";
import * as resend from "../../../../src/integrations/resend/client";
import { throttle } from "../../../../src/modules/rate-limit/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** `/organization/invite-member` with `resend: true`, which the `before` hook answers. */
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
  setSystemTime();
});

/** The provider configured, recording each send, refusing while `down` says so. */
function provider(down = { now: false }) {
  const configured = spyOn(resend, "resendConfigured").mockReturnValue(true);
  const send = spyOn(resend, "sendWithResend").mockImplementation(async () => {
    if (down.now) throw new Error("provider down");
    return { id: "email_1" };
  });
  restore.push(
    () => configured.mockRestore(),
    () => send.mockRestore(),
  );
  return send;
}

async function invited() {
  const owner = await signUpWithOrganization(app, "owner@test.dev", "Acme");
  const sent = await owner.client.call<{ id: string }>("/api/auth/organization/invite-member", {
    organizationId: owner.organizationId,
    email: "guest@test.dev",
    role: "editor",
  });
  expect(sent.status).toBe(200);
  return { owner, invitationId: sent.json.id };
}

const resendTo = (client: RealAuthClient, organizationId: string, email = "guest@test.dev") =>
  client.call<{ id?: string; code?: string }>("/api/auth/organization/invite-member", {
    organizationId,
    email,
    role: "editor",
    resend: true,
  });

async function expiryOf(id: string) {
  const [row] = await db
    .select({ expiresAt: invitation.expiresAt, status: invitation.status })
    .from(invitation)
    .where(eq(invitation.id, id));
  return row;
}

describe("an invitation sent again", () => {
  it("mails it again, counts its expiry from now, and records it", async () => {
    const start = new Date("2026-06-01T09:00:00Z");
    setSystemTime(start);
    const { owner, invitationId } = await invited();

    // Past its first expiry, which the cleanup has not marked yet.
    const later = new Date(start.getTime() + (LIMITS.invitationHours + 1) * HOUR);
    setSystemTime(later);
    // A month on, the owner's session has ended: they sign in again, as they would.
    expect((await owner.client.signIn("owner@test.dev")).status).toBe(200);
    const send = provider();
    const again = await resendTo(owner.client, owner.organizationId);
    expect(again.status).toBe(200);
    expect(again.json.id).toBe(invitationId);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await expiryOf(invitationId)).toEqual({
      expiresAt: new Date(later.getTime() + LIMITS.invitationHours * HOUR),
      status: "pending",
    });
    expect(
      await db
        .select({ actorId: auditLog.actorId, metadata: auditLog.metadata })
        .from(auditLog)
        .where(eq(auditLog.action, "member.invitation_resent")),
    ).toEqual([{ actorId: owner.userId, metadata: { email: "guest@test.dev" } }]);
  });

  it("brings back an invitation the cleanup marked expired", async () => {
    // 14/12/2026: the members page offered to send again an invitation the cleanup had marked,
    // and the resend answered it was not there.
    const start = new Date("2026-06-01T09:00:00Z");
    setSystemTime(start);
    const { owner, invitationId } = await invited();
    const later = new Date(start.getTime() + (LIMITS.invitationHours + 1) * HOUR);
    setSystemTime(later);
    await db.update(invitation).set({ status: "expired" }).where(eq(invitation.id, invitationId));
    expect((await owner.client.signIn("owner@test.dev")).status).toBe(200);
    const send = provider();
    const again = await resendTo(owner.client, owner.organizationId);
    expect(again.status).toBe(200);
    expect(again.json.id).toBe(invitationId);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await expiryOf(invitationId)).toEqual({
      expiresAt: new Date(later.getTime() + LIMITS.invitationHours * HOUR),
      status: "pending",
    });
  });

  it("spends the organization's invitation budget, and stops once it is spent", async () => {
    const { owner, invitationId } = await invited();
    provider();
    const key = `invite:${owner.organizationId}`;
    const counted = async () =>
      (await db.select({ count: throttle.count }).from(throttle).where(eq(throttle.key, key)))[0]
        ?.count;
    const before = await counted();
    expect((await resendTo(owner.client, owner.organizationId)).status).toBe(200);
    expect(await counted()).toBe((before ?? 0) + 1);

    await db
      .update(throttle)
      .set({ count: 999, windowStart: sql`now()` })
      .where(eq(throttle.key, key));
    const { expiresAt } = (await expiryOf(invitationId)) ?? {};
    const refused = await resendTo(owner.client, owner.organizationId);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).not.toBeNull();
    expect((await expiryOf(invitationId))?.expiresAt).toEqual(expiresAt as Date);
  });

  it("answers 503 when the provider refuses, and changes nothing", async () => {
    const { owner, invitationId } = await invited();
    const before = await expiryOf(invitationId);
    provider({ now: true });
    const refused = await resendTo(owner.client, owner.organizationId);
    expect(refused.status).toBe(503);
    expect(await expiryOf(invitationId)).toEqual(before);
    expect(
      await db
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(eq(auditLog.action, "member.invitation_resent")),
    ).toEqual([]);
  });

  it("answers an address with no pending invitation as one that does not exist", async () => {
    const { owner } = await invited();
    provider();
    const refused = await resendTo(owner.client, owner.organizationId, "nobody@test.dev");
    expect({ status: refused.status, code: refused.json.code }).toEqual({
      status: 400,
      code: "INVITATION_NOT_FOUND",
    });
  });

  it("is refused to a member whose role may not invite, and to another organization", async () => {
    const { owner, invitationId } = await invited();
    provider();
    // The guest joins as a plain member: the invitation is then settled, so another is sent.
    const guest = new RealAuthClient(app);
    await guest.signIn("guest@test.dev");
    await guest.call("/api/auth/organization/accept-invitation", { invitationId });
    const second = await owner.client.call<{ id: string }>("/api/auth/organization/invite-member", {
      organizationId: owner.organizationId,
      email: "third@test.dev",
      role: "editor",
    });
    const asMember = await resendTo(guest, owner.organizationId, "third@test.dev");
    expect({ status: asMember.status, code: asMember.json.code }).toEqual({
      status: 403,
      code: "FORBIDDEN",
    });

    const stranger = await signUpWithOrganization(app, "stranger@test.dev", "Other");
    const foreign = await resendTo(stranger.client, owner.organizationId, "third@test.dev");
    expect({ status: foreign.status, code: foreign.json.code }).toEqual({
      status: 400,
      code: "ORGANIZATION_NOT_FOUND",
    });
    expect(
      await db
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, "member.invitation_resent"),
            eq(auditLog.targetId, second.json.id),
          ),
        ),
    ).toEqual([]);
  });
});

describe("the invitations a person received", () => {
  it("lists the pending ones sent to the caller's own address alone", async () => {
    const { owner } = await invited();
    await owner.client.call("/api/auth/organization/invite-member", {
      organizationId: owner.organizationId,
      email: "someone-else@test.dev",
      role: "editor",
    });
    const guest = new RealAuthClient(app);
    await guest.signIn("guest@test.dev");
    const listed = await guest.call<{ email: string; organizationName: string }[]>(
      "/api/auth/organization/list-user-invitations",
    );
    expect(listed.status).toBe(200);
    expect(listed.json.map((row) => [row.email, row.organizationName])).toEqual([
      ["guest@test.dev", "Acme"],
    ]);

    // Another's address cannot be asked for from a browser.
    const named = await guest.call(
      "/api/auth/organization/list-user-invitations?email=someone-else@test.dev",
    );
    expect(named.status).toBe(400);
  });
});
