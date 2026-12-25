import { beforeEach, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { auditLog, invitation, member, organization } from "../../../../src/db/schema";
import { deleteOrganizationOnRequest } from "../../../../src/modules/auth/organization-deletion";
import { purgeDeletedOrganizations } from "../../../../src/modules/organizations";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb, whileLocked } from "../../../helpers/db";
import { platformEventsDuring } from "../../../helpers/logs";
import {
  createSecondOrganization,
  RealAuthClient,
  signUpWithOrganization,
} from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** The `before` hook answers `/organization/delete`: marked at once, purged later by the worker. */
const app = createTestApp();

async function listed(client: RealAuthClient): Promise<string[]> {
  const res = await client.call<{ id: string }[]>("/api/auth/organization/list");
  return res.json.map((org) => org.id);
}

/** The owner of Acme, and a colleague who joined it. */
async function team() {
  const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
  await owner.client.call("/api/auth/organization/invite-member", {
    email: "colleague@example.test",
    role: "editor",
  });
  const [pending] = await db.select().from(invitation);
  const colleague = new RealAuthClient(app);
  await colleague.signIn("colleague@example.test");
  await colleague.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id });
  return { owner, colleague };
}

describe("/organization/delete", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("hides the organization at once, says so, and leaves its rows to the purge", async () => {
    const { client, organizationId, userId } = await signUpWithOrganization(
      app,
      "owner@example.test",
      "Acme",
    );
    const kept = await createSecondOrganization(client);

    let answer: { status: number; json: { id?: string } } = { status: 0, json: {} };
    const events = await platformEventsDuring(async () => {
      answer = await client.call<{ id?: string }>("/api/auth/organization/delete", {
        organizationId,
      });
    });
    expect(answer.status).toBe(200);
    expect(answer.json.id).toBe(organizationId);
    expect(events.filter((event) => event.event === "platform.organization_deleted")).toEqual([
      expect.objectContaining({ targetId: organizationId, actorId: userId }),
    ]);

    // No one's: not listed, not active, no request acts in it.
    expect(await listed(client)).toEqual([kept]);
    expect((await client.call("/api/v1/audit")).status).toBe(403);
    // Its rows wait for the worker.
    const [row] = await db.select().from(organization).where(eq(organization.id, organizationId));
    expect(row?.deletedAt).toBeInstanceOf(Date);
    expect(
      await db.select().from(auditLog).where(eq(auditLog.organizationId, organizationId)),
    ).not.toHaveLength(0);

    expect(await purgeDeletedOrganizations()).toBe(1);
    expect(await db.select({ id: organization.id }).from(organization)).toEqual([{ id: kept }]);
    expect(
      await db.select().from(auditLog).where(eq(auditLog.organizationId, organizationId)),
    ).toEqual([]);
  });

  it("hides it from every member at once", async () => {
    const { owner, colleague } = await team();
    await createSecondOrganization(owner.client);
    expect(await listed(colleague)).toContain(owner.organizationId);

    const deleted = await owner.client.call("/api/auth/organization/delete", {
      organizationId: owner.organizationId,
    });
    expect(deleted.status).toBe(200);
    expect(await listed(colleague)).not.toContain(owner.organizationId);
    expect((await colleague.call("/api/v1/audit")).status).toBe(403);
  });

  it("refuses a member whose role may not delete it", async () => {
    const { owner, colleague } = await team();
    const refused = await colleague.call<{ code?: string }>("/api/auth/organization/delete", {
      organizationId: owner.organizationId,
    });
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe("FORBIDDEN");
    expect(await listed(owner.client)).toEqual([owner.organizationId]);
  });

  it("answers another organization as one that does not exist, and deletes nothing", async () => {
    const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
    const stranger = await signUpWithOrganization(app, "stranger@example.test", "Other");
    const refused = await stranger.client.call<{ code?: string }>("/api/auth/organization/delete", {
      organizationId: owner.organizationId,
    });
    expect(refused.status).toBe(400);
    expect(refused.json.code).toBe("ORGANIZATION_NOT_FOUND");
    expect(await listed(owner.client)).toEqual([owner.organizationId]);
  });

  it("answers an organization the caller left since the hook's check as one that does not exist", async () => {
    // The hook refuses a stranger first. The locked read answers the same in a race.
    const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
    const stranger = await signUpWithOrganization(app, "stranger@example.test", "Other");
    const refusal = await deleteOrganizationOnRequest(
      { user: { id: stranger.userId, name: "Stranger", email: "stranger@example.test" } },
      { organizationId: owner.organizationId },
    ).then(
      () => null,
      (error: { body?: { code?: string }; statusCode?: number }) => error.body?.code,
    );
    expect(refusal).toBe("ORGANIZATION_NOT_FOUND");
    expect(await listed(owner.client)).toEqual([owner.organizationId]);
  });

  it("deletes the last organization a person holds, who then holds none (decision 0027)", async () => {
    const { client, organizationId } = await signUpWithOrganization(
      app,
      "owner@example.test",
      "Acme",
    );
    expect((await client.call("/api/auth/organization/delete", { organizationId })).status).toBe(
      200,
    );
    expect(await listed(client)).toEqual([]);
  });

  it("leaves a member it held with no organization, none made for them (decision 0027)", async () => {
    const { owner, colleague } = await team();
    expect(await listed(colleague)).toEqual([owner.organizationId]);
    expect(
      (
        await owner.client.call("/api/auth/organization/delete", {
          organizationId: owner.organizationId,
        })
      ).status,
    ).toBe(200);
    expect(await listed(colleague)).toEqual([]);
  });

  it("refuses a request without a session", async () => {
    const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
    const anonymous = new RealAuthClient(app);
    const refused = await anonymous.call("/api/auth/organization/delete", {
      organizationId: owner.organizationId,
    });
    expect(refused.status).toBe(401);
    expect(await listed(owner.client)).toEqual([owner.organizationId]);
  });
});

describe("/organization/delete beside a change of role", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("reads the role the change committed, under the deletion's locks", async () => {
    const { client, organizationId, userId } = await signUpWithOrganization(
      app,
      "owner@example.test",
      "Acme",
    );
    // The owner demoted in a transaction still open when the deletion asks.
    const answer = await whileLocked(
      (tx) =>
        tx`update member set role = 'editor' where user_id = ${userId} and organization_id = ${organizationId}`,
      () => client.call("/api/auth/organization/delete", { organizationId }),
      { waiters: 1 },
    );

    expect(answer.status).toBe(403);
    const [row] = await db.select().from(organization).where(eq(organization.id, organizationId));
    expect(row?.deletedAt).toBeNull();
    expect(await db.select({ role: member.role }).from(member)).toEqual([{ role: "editor" }]);
  });
});
