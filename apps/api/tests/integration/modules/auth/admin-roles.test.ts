import { beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { DAY } from "@app/utils/time";
import { eq } from "drizzle-orm";
import { user } from "../../../../src/db/schema";
import { bannedNow } from "../../../../src/modules/auth/policies";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb, whileLocked } from "../../../helpers/db";
import { RealAuthClient } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

const app = createTestApp();
// `ADMIN_EMAILS` in `apps/api/.env.test`.
const OPERATOR = "operator@example.test";

async function signedIn(email: string) {
  const client = new RealAuthClient(app);
  expect((await client.signIn(email)).status).toBe(200);
  const me = await client.call<ApiResponse<UserProfileDTO>>("/api/v1/me");
  return { client, id: me.json.data.id };
}

const roleOf = async (id: string) =>
  (await db.select({ role: user.role }).from(user).where(eq(user.id, id)))[0]?.role;

/** The operator, and a second admin the environment does not name. */
async function twoAdmins() {
  const operator = await signedIn(OPERATOR);
  const colleague = await signedIn("colleague@example.test");
  const promoted = await operator.client.call("/api/auth/admin/set-role", {
    userId: colleague.id,
    role: "admin",
  });
  expect(promoted.status).toBe(200);
  return { operator, colleague };
}

describe("an admin's role", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("cannot be dropped by the admin themselves", async () => {
    const { colleague } = await twoAdmins();
    const refused = await colleague.client.call<{ code: string }>("/api/auth/admin/set-role", {
      userId: colleague.id,
      role: "user",
    });
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe("FORBIDDEN");
    expect(await roleOf(colleague.id)).toBe("admin");
  });

  it("cannot be dropped, suspended or removed when ADMIN_EMAILS names the account", async () => {
    const { operator, colleague } = await twoAdmins();
    const asks: [string, Record<string, unknown>][] = [
      ["/api/auth/admin/set-role", { userId: operator.id, role: "user" }],
      ["/api/auth/admin/ban-user", { userId: operator.id }],
      ["/api/auth/admin/remove-user", { userId: operator.id }],
    ];
    for (const [path, body] of asks) {
      const refused = await colleague.client.call<{ code: string }>(path, body);
      expect(refused.status, path).toBe(403);
      expect(refused.json.code, path).toBe("ADMIN_BY_CONFIGURATION");
    }
    expect(await roleOf(operator.id)).toBe("admin");
    const [row] = await db
      .select({ banned: user.banned })
      .from(user)
      .where(eq(user.id, operator.id));
    expect(row?.banned).not.toBe(true);
  });

  it("is still the admins' to change for an account the environment does not name", async () => {
    // The control: a guard that refused every demotion or removal would pass both tests above.
    const { operator, colleague } = await twoAdmins();
    const person = await signedIn("person@example.test");
    expect(
      (
        await operator.client.call("/api/auth/admin/set-role", {
          userId: colleague.id,
          role: "user",
        })
      ).status,
    ).toBe(200);
    expect(await roleOf(colleague.id)).toBe("user");
    expect(
      (await operator.client.call("/api/auth/admin/ban-user", { userId: colleague.id })).status,
    ).toBe(200);
    expect(
      (await operator.client.call("/api/auth/admin/remove-user", { userId: person.id })).status,
    ).toBe(200);
    expect(await roleOf(person.id)).toBeUndefined();
  });

  it("is left as it was by a body the endpoint refuses", async () => {
    // The guard writes before Better Auth validates: a refused body must reach no write.
    const { operator, colleague } = await twoAdmins();
    const asks: [string, Record<string, unknown>, number][] = [
      ["/api/auth/admin/ban-user", { userId: colleague.id, banExpiresIn: "soon" }, 400],
      ["/api/auth/admin/set-role", { userId: colleague.id, role: "superuser" }, 400],
      ["/api/auth/admin/set-role", { userId: colleague.id, role: "" }, 400],
    ];
    for (const [path, body, status] of asks)
      expect((await operator.client.call(path, body)).status, JSON.stringify(body)).toBe(status);
    const [row] = await db
      .select({ role: user.role, banned: user.banned })
      .from(user)
      .where(eq(user.id, colleague.id));
    expect(row).toEqual({ role: "admin", banned: false });
    // Not suspended: their session was kept.
    expect((await colleague.client.call("/api/v1/me")).status).toBe(200);
  });

  it("tells nobody but an admin which accounts the environment names", async () => {
    const operator = await signedIn(OPERATOR);
    const person = await signedIn("person@example.test");
    const refused = await person.client.call<{ code: string }>("/api/auth/admin/set-role", {
      userId: operator.id,
      role: "user",
    });
    expect(refused.status).toBe(403);
    expect(refused.json.code).not.toBe("ADMIN_BY_CONFIGURATION");
  });
});

describe("the platform's last admin", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  /** Each holds a long-expired ban, so a new ban must write its own expiry. */
  async function twoUnnamedAdmins() {
    const first = await signedIn("first@example.test");
    const second = await signedIn("second@example.test");
    await db
      .update(user)
      .set({ role: "admin", banned: true, banExpires: new Date(Date.now() - DAY) });
    return [first, second] as const;
  }

  for (const [act, ask] of [
    ["suspends", "/api/auth/admin/ban-user"],
    ["demotes", "/api/auth/admin/set-role"],
    ["removes", "/api/auth/admin/remove-user"],
  ] as const) {
    it(`is kept when two admins each ${act} the other at once`, async () => {
      const admins = await twoUnnamedAdmins();
      // Holds both rows until both requests are under way.
      const answers = await whileLocked(
        (tx) => tx`select id from "user" for update`,
        () =>
          admins.map((admin, index) =>
            admin.client.call(ask, { userId: admins[1 - index]?.id, role: "user" }),
          ),
        { waiters: 2 },
      );

      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 403]);
      const kept = await db
        .select({ banned: user.banned, banExpires: user.banExpires })
        .from(user)
        .where(eq(user.role, "admin"));
      expect(kept.filter((row) => !bannedNow(row))).toHaveLength(1);
    });
  }
});
