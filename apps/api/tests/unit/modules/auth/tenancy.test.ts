import { describe, expect, it } from "bun:test";
import { Hono } from "hono";
import { requireCaller, requirePermission } from "../../../../src/modules/auth";
import type { HonoEnv } from "../../../../src/types";

/**
 * The isolation coverage test reads `API_ROUTES`, so an operation that resolved an
 * organization without declaring it would have no isolation case and nothing missing it.
 */
function appWith(path: string, resolve: (c: Parameters<typeof requireCaller>[0]) => unknown) {
  const app = new Hono<HonoEnv>();
  app.get(path, async (c) => {
    await resolve(c);
    return c.text("resolved");
  });
  app.onError((error, c) => c.text(error.message, 500));
  return app;
}

describe("resolving the caller's organization", () => {
  it("is refused for an operation API_ROUTES declares for a person", async () => {
    const answer = await appWith("/api/v1/me", requireCaller).request("/api/v1/me");
    expect(answer.status).toBe(500);
    expect(await answer.text()).toBe(
      "GET /api/v1/me resolves the caller's organization, but API_ROUTES declares it person: declare it inOrganization()",
    );
  });

  it("is refused for an operation API_ROUTES does not list", async () => {
    const answer = await appWith("/api/v1/undeclared", (c) =>
      requirePermission(c, "readAuditLog"),
    ).request("/api/v1/undeclared");
    expect(answer.status).toBe(500);
    expect(await answer.text()).toContain("API_ROUTES declares it nowhere");
  });

  it("goes on to the session for an operation declared in an organization", async () => {
    // The control: past the declaration, the missing session is what refuses.
    const answer = await appWith("/api/v1/audit", requireCaller).request("/api/v1/audit");
    expect(answer.status).toBe(500);
    expect(await answer.text()).toBe("Unauthorized");
  });
});
