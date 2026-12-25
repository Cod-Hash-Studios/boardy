import { beforeEach, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { member, organization as organizationTable } from "../../../../src/db/schema";
import { accountDeletionImpact } from "../../../../src/modules/organizations";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { addTestMember, insertTestUser } from "../../../helpers/factories";
import { RealAuthClient, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** A guest is a member with the `guest` role, whom the organization never shows as one (decision 0027). */
const app = createTestApp();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
});

async function withGuest() {
  const owner = await signUpWithOrganization(app, "nathaniel@example.test", "Cod'Hash");
  const camille = await insertTestUser({ email: "camille@example.test", name: "Camille" });
  await addTestMember(owner.organizationId, camille.id, "guest");
  const guest = new RealAuthClient(app);
  await guest.signIn("camille@example.test");
  return { owner, guest, organizationId: owner.organizationId };
}

describe("a guest's organization endpoints", () => {
  it("answer 404 to every one that reads or changes the members, the invitations or the settings", async () => {
    const { guest, organizationId } = await withGuest();
    const [ownerRow] = await db.select().from(member).where(eq(member.role, "owner"));
    const asked = {
      "get-full-organization": await guest.call(
        `/api/auth/organization/get-full-organization?organizationId=${organizationId}`,
      ),
      "invite-member": await guest.call("/api/auth/organization/invite-member", {
        organizationId,
        email: "someone@example.test",
        role: "viewer",
      }),
      "remove-member": await guest.call("/api/auth/organization/remove-member", {
        organizationId,
        memberIdOrEmail: ownerRow?.id,
      }),
      "update-member-role": await guest.call("/api/auth/organization/update-member-role", {
        organizationId,
        memberId: ownerRow?.id,
        role: "viewer",
      }),
    };
    expect(Object.fromEntries(Object.entries(asked).map(([path, r]) => [path, r.status]))).toEqual({
      "get-full-organization": 404,
      "invite-member": 404,
      "remove-member": 404,
      "update-member-role": 404,
    });
  });

  it("answer 404 to one naming the guest's organization by its slug, while another is active", async () => {
    const { owner, organizationId } = await withGuest();
    // Camille is an editor of her own studio, active, and a guest of Cod'Hash.
    const studio = new RealAuthClient(app);
    await studio.signIn("camille@example.test");
    const made = await studio.call<{ id: string }>("/api/auth/organization/create", {
      name: "Studio Camille",
      slug: "studio-camille",
    });
    expect(made.status).toBe(200);
    const [own] = await db
      .select()
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId));
    const bySlug = await studio.call(
      `/api/auth/organization/get-full-organization?organizationSlug=${own?.slug}`,
    );
    const both = await studio.call(
      `/api/auth/organization/get-full-organization?organizationId=${made.json.id}&organizationSlug=${own?.slug}`,
    );
    expect([bySlug.status, both.status]).toEqual([404, 404]);
    // The control: her own studio, by its slug, answers.
    const mine = await studio.call(
      "/api/auth/organization/get-full-organization?organizationSlug=studio-camille",
    );
    expect(mine.status).toBe(200);
    void owner;
  });

  it("answer the switcher's and the invitation's as to anyone", async () => {
    const { guest, organizationId } = await withGuest();
    expect((await guest.call("/api/auth/organization/list")).status).toBe(200);
    expect((await guest.call("/api/auth/organization/set-active", { organizationId })).status).toBe(
      200,
    );
    expect((await guest.call("/api/auth/organization/list-user-invitations")).status).toBe(200);
  });

  it("stay open to a member of the same organization (the control)", async () => {
    const { owner, organizationId } = await withGuest();
    const full = await owner.client.call<{ members: { role: string }[] }>(
      `/api/auth/organization/get-full-organization?organizationId=${organizationId}`,
    );
    expect(full.status).toBe(200);
  });
});

describe("a guest among the members", () => {
  it("is never counted: an owner alone with guests deletes their account, the organization with it", async () => {
    const { owner, organizationId } = await withGuest();
    const impact = await accountDeletionImpact(owner.userId);
    expect(impact.blocking).toEqual([]);
    expect(impact.abandoned).toEqual([organizationId]);
  });

  it("is counted as soon as another member holds a role (the control)", async () => {
    const { owner, organizationId } = await withGuest();
    const julian = await insertTestUser({ email: "julian@example.test", name: "Julian" });
    await addTestMember(organizationId, julian.id, "editor");
    const impact = await accountDeletionImpact(owner.userId);
    expect(impact.blocking.map((row) => row.id)).toEqual([organizationId]);
  });
});
