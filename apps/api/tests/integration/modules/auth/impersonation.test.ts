import { beforeEach, describe, expect, it } from "bun:test";
import { desc, eq } from "drizzle-orm";
import { auditLog, invitation, member, session, user } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/** On `/api/auth/*`. The hour's bound is in `./sessions.test.ts`, `/api/v1/*` in `./middleware.test.ts`. */
const app = createTestApp();
const PERSON = "claire@northwind.example";
// `ADMIN_EMAILS` in `apps/api/.env.test`.
const OPERATOR = "operator@example.test";

async function impersonating() {
  const person = await signUpWithOrganization(app, PERSON, "Northwind");
  const operator = new RealAuthClient(app);
  expect((await operator.signIn(OPERATOR)).status).toBe(200);
  const started = await operator.call<{ session: { userId: string } }>(
    "/api/auth/admin/impersonate-user",
    { userId: person.userId },
  );
  expect(started.status).toBe(200);
  return { person, operator };
}

const nameOf = async (id: string) =>
  (await db.select({ name: user.name }).from(user).where(eq(user.id, id)))[0]?.name;

describe("an impersonation", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("changes nothing of the person's own account", async () => {
    const { person, operator } = await impersonating();
    const before = await nameOf(person.userId);
    const refused: [string, unknown?][] = [
      ["/api/auth/update-user", { name: "Renamed" }],
      ["/api/auth/update-user", { locale: "en" }],
      ["/api/auth/change-email", { newEmail: "taken@elsewhere.example" }],
      ["/api/auth/delete-user", {}],
      ["/api/auth/organization/leave", { organizationId: person.organizationId }],
      ["/api/auth/organization/create", { name: "Mine", slug: "mine" }],
    ];
    for (const [path, body] of refused) {
      const answer = await operator.call<{ code: string }>(path, body);
      expect(answer.status, path).toBe(403);
      expect(answer.json.code, path).toBe("FORBIDDEN");
    }
    // The name's own route, on `/api/v1`, where an impersonation acts as the person.
    const renamed = await operator.patch<{ code: string }>("/api/v1/me", { name: "Renamed" }, 1);
    expect(renamed.status).toBe(403);
    expect(renamed.json.code).toBe("FORBIDDEN");
    // The person's sessions are closed to everyone (`closed-endpoints.test.ts`).
    for (const path of ["/list-sessions", "/revoke-sessions", "/revoke-other-sessions"]) {
      const answer = await operator.send(`/api/auth${path}`, {
        method: path === "/list-sessions" ? "GET" : "POST",
        headers: { "content-type": "application/json" },
        ...(path === "/list-sessions" ? {} : { body: "{}" }),
      });
      expect(answer.status, path).toBe(404);
    }
    expect(await nameOf(person.userId)).toBe(before);
    // The person's own session is untouched, and so is their membership.
    expect((await person.client.call("/api/v1/me")).status).toBe(200);
  });

  it("grants nobody access that outlives it", async () => {
    // An invitation or a role would outlast the impersonation.
    const { person, operator } = await impersonating();
    const [membership] = await db
      .select({ id: member.id, role: member.role })
      .from(member)
      .where(eq(member.userId, person.userId));
    const refused: [string, unknown][] = [
      [
        "/api/auth/organization/invite-member",
        { organizationId: person.organizationId, email: OPERATOR, role: "owner" },
      ],
      [
        "/api/auth/organization/invite-member",
        { organizationId: person.organizationId, email: "paul@acme.example", role: "editor" },
      ],
      [
        "/api/auth/organization/update-member-role",
        { organizationId: person.organizationId, memberId: membership?.id, role: "editor" },
      ],
    ];
    for (const [path, body] of refused) {
      const answer = await operator.call<{ code: string }>(path, body);
      expect(answer.status, path).toBe(403);
      expect(answer.json.code, path).toBe("FORBIDDEN");
    }
    expect(await db.select().from(invitation)).toEqual([]);
    const [after] = await db
      .select({ role: member.role })
      .from(member)
      .where(eq(member.id, membership?.id ?? ""));
    expect(after?.role).toBe(membership?.role);
  });

  it("reads and acts in the person's organization, recorded with the operator's name", async () => {
    // The control: an impersonation that answered nothing would pass the test above.
    const { person, operator } = await impersonating();
    expect((await operator.call("/api/auth/get-session")).status).toBe(200);
    expect((await operator.call("/api/auth/organization/list")).status).toBe(200);
    const renamed = await operator.patch("/api/v1/organization", { name: "Northwind Group" }, 1);
    expect(renamed.status).toBe(200);
    const [entry] = await db
      .select({ actorId: auditLog.actorId, impersonatedBy: auditLog.impersonatedBy })
      .from(auditLog)
      .where(eq(auditLog.action, "organization.updated"))
      .orderBy(desc(auditLog.createdAt))
      .limit(1);
    expect(entry?.actorId).toBe(person.userId);
    expect(entry?.impersonatedBy).not.toBeNull();
  });

  it("records what it does to an organization as the person's, its operator named", async () => {
    // The hook gets the invitation, not who acted, so the actor is the resolved session.
    const person = await signUpWithOrganization(app, PERSON, "Northwind");
    expect(
      (
        await person.client.call("/api/auth/organization/invite-member", {
          email: "guest@example.test",
          role: "editor",
        })
      ).status,
    ).toBe(200);
    const [pending] = await db.select().from(invitation);
    const operator = new RealAuthClient(app);
    await operator.signIn(OPERATOR);
    const operatorId = (await operator.call<{ user: { id: string } }>("/api/auth/get-session")).json
      .user.id;
    await operator.call("/api/auth/admin/impersonate-user", { userId: person.userId });

    const cancelled = await operator.call("/api/auth/organization/cancel-invitation", {
      invitationId: pending?.id,
    });
    expect(cancelled.status).toBe(200);
    const [entry] = await db
      .select({ actorId: auditLog.actorId, impersonatedBy: auditLog.impersonatedBy })
      .from(auditLog)
      .where(eq(auditLog.action, "member.invitation_cancelled"));
    expect(entry).toEqual({ actorId: person.userId, impersonatedBy: operatorId });
  });

  it("ends once its operator is demoted or suspended", async () => {
    for (const change of [{ role: "user" }, { banned: true }]) {
      await resetDb();
      const { operator } = await impersonating();
      await db.update(user).set(change).where(eq(user.email, OPERATOR));
      const refused = await operator.call<{ message: string; code: string }>(
        "/api/auth/organization/list",
      );
      expect(refused.status).toBe(401);
      expect(refused.json).toMatchObject({ message: "Impersonation ended", code: "UNAUTHORIZED" });
      expect((await operator.call("/api/v1/me")).status).toBe(401);
    }
  });

  it("can always be stopped, past the hour or once its operator is demoted", async () => {
    const { person, operator } = await impersonating();
    await db
      .update(session)
      .set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
      .where(eq(session.userId, person.userId));
    await db.update(user).set({ role: "user" }).where(eq(user.email, OPERATOR));
    const stopped = await operator.call<{ user: { email: string } }>(
      "/api/auth/admin/stop-impersonating",
      {},
    );
    expect(stopped.status).toBe(200);
    expect(stopped.json.user.email).toBe(OPERATOR);
  });
});
