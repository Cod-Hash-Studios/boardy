import { beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { and, eq } from "drizzle-orm";
import { invitation, member, organization } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { insertTestOrganization, insertTestUser } from "../../../helpers/factories";
import {
  createSecondOrganization,
  RealAuthClient,
  signUpWithOrganization,
} from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** A person holds no organization until they make one, and may come to hold none again (decision 0027). */
const app = createTestApp();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
});

async function profileOf(client: RealAuthClient) {
  return (await client.call<ApiResponse<UserProfileDTO>>("/api/v1/me")).json.data;
}

async function holdings(userId: string) {
  return db
    .select({ organizationId: member.organizationId, role: member.role })
    .from(member)
    .where(eq(member.userId, userId));
}

/** `owner` invites `email` as an editor, who signs in and accepts. */
async function joined(owner: Awaited<ReturnType<typeof signUpWithOrganization>>, email: string) {
  await owner.client.call("/api/auth/organization/invite-member", {
    email,
    role: "editor",
    organizationId: owner.organizationId,
  });
  const [pending] = await db.select().from(invitation).where(eq(invitation.email, email));
  const client = new RealAuthClient(app);
  await client.signIn(email);
  await client.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id });
  return { client, id: (await profileOf(client)).id };
}

describe("a person with no organization", () => {
  it("is what a sign-up by a code leaves: no membership, no active organization", async () => {
    const client = new RealAuthClient(app);
    expect((await client.signIn("new@example.test")).status).toBe(200);
    const me = await profileOf(client);
    expect(me.activeOrganizationId).toBeNull();
    expect(await holdings(me.id)).toEqual([]);
  });

  it("is what a removal from the last organization held leaves, with none made for them", async () => {
    const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
    const colleague = await joined(owner, "colleague@example.test");
    const [membership] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, colleague.id), eq(member.organizationId, owner.organizationId)));
    const removed = await owner.client.call("/api/auth/organization/remove-member", {
      organizationId: owner.organizationId,
      memberIdOrEmail: membership?.id,
    });
    expect(removed.status).toBe(200);
    expect(await holdings(colleague.id)).toEqual([]);
  });

  it("may leave the last organization they hold", async () => {
    const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
    const colleague = await joined(owner, "colleague@example.test");
    const left = await colleague.client.call("/api/auth/organization/leave", {
      organizationId: owner.organizationId,
    });
    expect(left.status).toBe(200);
    expect(await holdings(colleague.id)).toEqual([]);
  });
});

describe("the organization a sign-in opens", () => {
  it("AUTH-11: is the one used last, while still held", async () => {
    const { client, userId } = await signUpWithOrganization(app, "owner@example.test", "Acme");
    const second = await createSecondOrganization(client, "Beta");
    await client.call("/api/auth/organization/set-active", { organizationId: second });
    await client.call("/api/auth/sign-out", {});

    const again = new RealAuthClient(app);
    await again.signIn("owner@example.test");
    expect((await profileOf(again)).activeOrganizationId).toBe(second);
    expect((await holdings(userId)).length).toBe(2);
  });

  it("AUTH-11: is the first held by name, once the one used last is left", async () => {
    const owner = await signUpWithOrganization(app, "owner@example.test", "Zeta");
    const other = await signUpWithOrganization(app, "other@example.test", "Alpha");
    const colleague = await joined(owner, "colleague@example.test");
    await other.client.call("/api/auth/organization/invite-member", {
      email: "colleague@example.test",
      role: "viewer",
      organizationId: other.organizationId,
    });
    const [pending] = await db
      .select()
      .from(invitation)
      .where(eq(invitation.organizationId, other.organizationId));
    await colleague.client.call("/api/auth/organization/accept-invitation", {
      invitationId: pending?.id,
    });
    await colleague.client.call("/api/auth/organization/set-active", {
      organizationId: owner.organizationId,
    });
    await colleague.client.call("/api/auth/organization/leave", {
      organizationId: owner.organizationId,
    });
    await colleague.client.call("/api/auth/sign-out", {});

    const again = new RealAuthClient(app);
    await again.signIn("colleague@example.test");
    expect((await profileOf(again)).activeOrganizationId).toBe(other.organizationId);
  });
});

describe("the organization limit", () => {
  it("counts no guest membership: ten as a guest, one of one's own may still be made", async () => {
    const person = await insertTestUser({ email: "camille@example.test" });
    for (let i = 0; i < 10; i++) await insertTestOrganization(person.id, "guest");
    const client = new RealAuthClient(app);
    await client.signIn("camille@example.test");
    const made = await client.call("/api/auth/organization/create", {
      name: "Camille Studio",
      slug: "camille-studio",
    });
    expect(made.status).toBe(200);
    const owned = await db
      .select({ id: organization.id })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(and(eq(member.userId, person.id), eq(member.role, "owner")));
    expect(owned).toHaveLength(1);
  });

  it("refuses an eleventh organization held as a member", async () => {
    const person = await insertTestUser({ email: "busy@example.test" });
    for (let i = 0; i < 10; i++) await insertTestOrganization(person.id, "editor");
    const client = new RealAuthClient(app);
    await client.signIn("busy@example.test");
    const refused = await client.call("/api/auth/organization/create", {
      name: "Eleventh",
      slug: "eleventh",
    });
    expect(refused.status).toBe(403);
  });
});
