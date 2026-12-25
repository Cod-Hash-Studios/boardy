import { beforeEach, describe, expect, it } from "bun:test";
import { agentSession, expectOk, invite, setUp, signIn } from "@app/tooling/accounts";
import { and, eq } from "drizzle-orm";
import { member, projects, user } from "../../src/db/schema";
import { clearTestUser, useRealAuth } from "../helpers/auth-mock";
import { db, resetDb } from "../helpers/db";
import { testOtp } from "../helpers/real-auth";
import { startScreensStore } from "../helpers/screens";
import { createTestApp } from "../helpers/test-app";

/**
 * Runs the seed's steps (`packages/tooling/accounts.ts`) against the app, so a
 * contract change they depend on fails here, not on a fresh stack's first walk.
 */
const app = createTestApp();
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const fetcher = async (url: URL, init: RequestInit) => app.request(url.toString(), init);

describe("the seed's accounts", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("names an owner and a member, with an organization the member is invited into", async () => {
    const owner = await setUp(
      await signIn(origin, "owner@example.test", testOtp(), fetcher),
      "Olivia Owner",
      { name: "Demo", slug: "demo" },
    );
    const joined = await invite(
      owner,
      await setUp(await signIn(origin, "member@example.test", testOtp(), fetcher), "Maya Member"),
      "editor",
    );
    const named = await db.select({ name: user.name, revision: user.revision }).from(user);
    expect(named.map(({ name, revision }) => `${name}@${revision}`).sort()).toEqual([
      "Maya Member@2",
      "Olivia Owner@2",
    ]);
    const [membership] = await db
      .select({ role: member.role })
      .from(member)
      .where(
        and(
          eq(member.userId, joined.userId),
          eq(member.organizationId, owner.organizationId ?? ""),
        ),
      );
    expect(membership?.role).toBe("editor");
  });

  it("writes as the owner's folder link: its bearer alone, no cookie, as seeds/agents.ts hands it to screens", async () => {
    startScreensStore();
    const owner = await setUp(
      await signIn(origin, "owner@example.test", testOtp(), fetcher),
      "Olivia Owner",
      { name: "Demo", slug: "demo" },
    );
    const [project] = await db
      .insert(projects)
      .values({
        organizationId: owner.organizationId ?? "",
        name: "Pomelo",
        logoColor: "#ff7a45",
      })
      .returning({ id: projects.id });
    const made = (
      (await (
        await expectOk(
          owner.send(
            "POST",
            "/api/v1/agent-links",
            {
              kind: "folder",
              name: "Claude Code · MacBook de Nathaniel",
              scope: [{ kind: "project", id: project?.id }],
            },
            { "idempotency-key": crypto.randomUUID() },
          ),
        )
      ).json()) as { data: { id: string; secret: string } }
    ).data;
    const folder = agentSession(origin, made.id, made.secret, async (url, init) => {
      // Never a cookie beside the bearer: the API would refuse both identities at once.
      expect(new Headers(init.headers).get("cookie")).toBeNull();
      return fetcher(url, init);
    });
    const variables = await folder.send(
      "PUT",
      `/api/v1/projects/${project?.id}/variables`,
      { css: ":root{}" },
      { "idempotency-key": crypto.randomUUID() },
    );
    expect(variables.status).toBe(200);
    // The person's own session writes none (§5).
    const refused = await owner.send(
      "PUT",
      `/api/v1/projects/${project?.id}/variables`,
      { css: ":root{}" },
      { "idempotency-key": crypto.randomUUID() },
    );
    expect(refused.status).toBe(403);
  });
});
