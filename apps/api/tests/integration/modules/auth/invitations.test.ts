import { beforeEach, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { invitation, member, user } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** Sending invitations is in `flows.test.ts`. */
const app = createTestApp();

/** An invitation from the owner of Acme to the guest, and the guest signed in. */
async function invited() {
  const { client: owner } = await signUpWithOrganization(app, "owner@example.test", "Acme");
  await owner.call("/api/auth/organization/invite-member", {
    email: "guest@example.test",
    role: "editor",
  });
  const [pending] = await db.select().from(invitation);
  if (!pending) throw new Error("the invitation was not created");
  const guest = new RealAuthClient(app);
  await guest.signIn("guest@example.test");
  return { owner, guest, invitationId: pending.id };
}

describe("an invitation that is not there", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("is answered with the code accepting one answers, so the page can say why", async () => {
    // Better Auth's read answers with the code accepting the invitation answers.
    const guest = new RealAuthClient(app);
    await guest.signIn("guest@example.test");
    const read = await guest.call<{ code: string; message: string }>(
      `/api/auth/organization/get-invitation?id=${crypto.randomUUID()}`,
    );
    expect(read.status).toBe(400);
    expect(read.json).toEqual({ code: "INVITATION_NOT_FOUND", message: "Invitation not found" });
  });

  it("says the same of one that has expired", async () => {
    const { guest, invitationId } = await invited();
    await db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(invitation.id, invitationId));

    const read = await guest.call<{ code: string }>(
      `/api/auth/organization/get-invitation?id=${invitationId}`,
    );
    expect(read.status).toBe(400);
    expect(read.json.code).toBe("INVITATION_NOT_FOUND");
  });

  it("leaves a readable invitation alone", async () => {
    // The control: a translation that caught every answer would pass the tests above.
    const { guest, invitationId } = await invited();
    const read = await guest.call<{ id: string; organizationName: string }>(
      `/api/auth/organization/get-invitation?id=${invitationId}`,
    );
    expect(read.status).toBe(200);
    expect(read.json).toMatchObject({ id: invitationId, organizationName: "Acme" });
  });
});

describe("an invitation to an unproven address", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("cannot be read or accepted until the address is verified", async () => {
    const { guest, invitationId } = await invited();
    // An account whose address its provider did not vouch for.
    await db.update(user).set({ emailVerified: false }).where(eq(user.email, "guest@example.test"));

    const read = await guest.call<{ code: string }>(
      `/api/auth/organization/get-invitation?id=${invitationId}`,
    );
    expect(read.status).toBe(403);
    expect(read.json.code).toBe("EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION");

    const accepted = await guest.call<{ code: string }>(
      "/api/auth/organization/accept-invitation",
      { invitationId },
    );
    expect(accepted.status).toBe(403);
    expect(accepted.json.code).toBe(
      "EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION",
    );

    // The control: the same person, once the address is proven, joins.
    await db.update(user).set({ emailVerified: true }).where(eq(user.email, "guest@example.test"));
    const joined = await guest.call("/api/auth/organization/accept-invitation", { invitationId });
    expect(joined.status).toBe(200);
  });
});

describe("a role spelled otherwise than the roles", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("is refused in an invitation, which Better Auth would store as sent", async () => {
    const { client: owner } = await signUpWithOrganization(app, "owner@example.test", "Acme");
    for (const role of [" admin", "admin ", "member, admin", "Admin"]) {
      const sent = await owner.call<{ code?: string }>("/api/auth/organization/invite-member", {
        email: "guest@example.test",
        role,
      });
      expect({ role, status: sent.status, code: sent.json?.code }).toEqual({
        role,
        status: 400,
        code: "VALIDATION_ERROR",
      });
    }
    expect(await db.select().from(invitation)).toHaveLength(0);
  });

  it("is refused in a role change, which keeps the role as it was", async () => {
    const { owner, guest, invitationId } = await invited();
    expect(
      (await guest.call("/api/auth/organization/accept-invitation", { invitationId })).status,
    ).toBe(200);
    const [joined] = await db.select().from(member).where(eq(member.role, "editor"));
    if (!joined) throw new Error("the guest did not join");

    const changed = await owner.call<{ code?: string }>(
      "/api/auth/organization/update-member-role",
      { memberId: joined.id, role: "admin " },
    );
    expect({ status: changed.status, code: changed.json?.code }).toEqual({
      status: 400,
      code: "VALIDATION_ERROR",
    });
    const [after] = await db.select().from(member).where(eq(member.id, joined.id));
    expect(after?.role).toBe("editor");
  });
});

describe("one pending invitation per address", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  const statuses = async () =>
    (await db.select({ status: invitation.status }).from(invitation))
      .map((row) => row.status)
      .sort();

  it("lets an address whose invitation expired, before the cleanup marked it, be invited again", async () => {
    const { client: owner } = await signUpWithOrganization(app, "owner@example.test", "Acme");
    const invite = () =>
      owner.call("/api/auth/organization/invite-member", {
        email: "guest@example.test",
        role: "editor",
      });
    expect((await invite()).status).toBe(200);
    await db.update(invitation).set({ expiresAt: new Date(Date.now() - 60_000) });

    expect((await invite()).status).toBe(200);
    expect(await statuses()).toEqual(["expired", "pending"]);
  });

  it("refuses a second pending invitation to an address, whatever its case, with 409", async () => {
    const {
      client: owner,
      organizationId,
      userId,
    } = await signUpWithOrganization(app, "owner@example.test", "Acme");
    // A mixed-case address Better Auth's lowercased lookup misses, as two
    // simultaneous requests miss each other's.
    await db.insert(invitation).values({
      organizationId,
      email: "Guest@Example.test",
      role: "editor",
      status: "pending",
      inviterId: userId,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const refused = await owner.call<{ code?: string }>("/api/auth/organization/invite-member", {
      email: "guest@example.test",
      role: "editor",
    });
    expect(refused.status).toBe(409);
    expect(refused.json.code).toBe("CONFLICT");
    expect(await statuses()).toEqual(["pending"]);
  });
});
