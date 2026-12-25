import { beforeEach, describe, expect, it } from "bun:test";
import { LIMITS } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { eq } from "drizzle-orm";
import { user as userTable } from "../../../src/db/schema";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { createTestSession, insertTestUser, removeMembership } from "../../helpers/factories";
import { GET, PATCH, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

describe("GET /api/v1/me", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  it("returns 200 with the profile read from the database", async () => {
    const { user, org } = await signInMember("owner", {
      person: { name: "Anna Dupont", image: "https://img.test/a.png", locale: "en" },
    });

    const { status, json, raw } = await GET(app, "/api/v1/me", withAuth());
    expect(status).toBe(200);
    expect(raw.headers.get("cache-control")).toBe("private, no-store");
    expectSuccess<UserProfileDTO>(json);
    expect(json.data).toEqual({
      id: user.id,
      name: "Anna Dupont",
      email: user.email,
      image: "https://img.test/a.png",
      emailVerified: true,
      role: "user",
      locale: "en",
      activeOrganizationId: org.id,
      createdAt: user.createdAt.toISOString(),
      revision: 1,
    });
    expect(raw.headers.get("etag")).toBe('"1"');
  });

  it("reports the platform admin role, even when combined with other roles", async () => {
    const user = await insertTestUser({ role: "admin,user" });
    await setTestUser(user);
    const { json } = await GET(app, "/api/v1/me", withAuth());
    expectSuccess<UserProfileDTO>(json);
    expect(json.data.role).toBe("admin");
    expect(json.data.activeOrganizationId).toBeNull();
  });

  it("keeps emails unique regardless of case", async () => {
    await insertTestUser({ email: "case@test.dev" });
    await expect(insertTestUser({ email: "Case@Test.dev" })).rejects.toThrow();
  });

  it("answers 401 once the account is deleted, its sessions with it", async () => {
    const user = await insertTestUser();
    await setTestUser(user);
    await db.delete(userTable).where(eq(userTable.id, user.id));
    const { status, json } = await GET(app, "/api/v1/me", withAuth());
    expect(status).toBe(401);
    expectFail(json, "UNAUTHORIZED");
  });

  it("reports no active organization once the membership is gone", async () => {
    // The session keeps `activeOrganizationId` after the membership is gone.
    // Reporting it would keep the web from sending the user to onboarding.
    const { user, org: organization } = await signInMember();

    const before = await GET(app, "/api/v1/me", withAuth());
    expectSuccess<UserProfileDTO>(before.json);
    expect(before.json.data.activeOrganizationId).toBe(organization.id);

    await removeMembership(user.id, organization.id);

    const after = await GET(app, "/api/v1/me", withAuth());
    expectSuccess<UserProfileDTO>(after.json);
    expect(after.json.data.activeOrganizationId).toBeNull();
  });
});

describe("PATCH /api/v1/me", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  const at = (revision: number) => withAuth({ headers: { "If-Match": `"${revision}"` } });
  const nameOf = async (id: string) =>
    (await db.select().from(userTable).where(eq(userTable.id, id)))[0];

  it("renames the account against the revision read, and raises it", async () => {
    const { user, org } = await signInMember("owner", { person: { name: "Anna" } });
    const { status, json, raw } = await PATCH(app, "/api/v1/me", { name: "  Anna Dupont " }, at(1));
    expect(status).toBe(200);
    expectSuccess<UserProfileDTO>(json);
    expect(json.data).toMatchObject({
      id: user.id,
      name: "Anna Dupont",
      activeOrganizationId: org.id,
      revision: 2,
    });
    expect(raw.headers.get("etag")).toBe('"2"');
    expect(await nameOf(user.id)).toMatchObject({ name: "Anna Dupont", revision: 2 });
  });

  it("refuses a rename made on a revision another saved over, and one naming none", async () => {
    const user = await insertTestUser({ name: "Anna" });
    await setTestUser(user);
    expect((await PATCH(app, "/api/v1/me", { name: "First" }, at(1))).status).toBe(200);
    const stale = await PATCH(app, "/api/v1/me", { name: "Second" }, at(1));
    expect(stale.status).toBe(412);
    expectFail(stale.json, "REVISION_CHANGED");
    expect(stale.raw.headers.get("etag")).toBe('"2"');
    const unnamed = await PATCH(app, "/api/v1/me", { name: "Third" }, withAuth());
    expect(unnamed.status).toBe(428);
    expectFail(unnamed.json, "REVISION_REQUIRED");
    expect(await nameOf(user.id)).toMatchObject({ name: "First", revision: 2 });
  });

  it("refuses a name out of its bounds", async () => {
    const user = await insertTestUser({ name: "Anna" });
    await setTestUser(user);
    for (const name of ["", "   ", "x".repeat(LIMITS.personName + 1)]) {
      const { status, json } = await PATCH(app, "/api/v1/me", { name }, at(1));
      expect(status).toBe(400);
      expectFail(json, "VALIDATION_ERROR");
    }
    expect(await nameOf(user.id)).toMatchObject({ name: "Anna", revision: 1 });
  });

  it("refuses an operator acting as the person: the account is theirs alone", async () => {
    const operator = await insertTestUser({ role: "admin" });
    const user = await insertTestUser({ name: "Anna" });
    await setTestUser(user, createTestSession(user.id, { impersonatedBy: operator.id }));
    const { status, json } = await PATCH(app, "/api/v1/me", { name: "Renamed" }, at(1));
    expect(status).toBe(403);
    expectFail(json, "FORBIDDEN");
    expect(await nameOf(user.id)).toMatchObject({ name: "Anna", revision: 1 });
  });
});
