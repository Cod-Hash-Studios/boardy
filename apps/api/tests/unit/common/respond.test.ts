import { describe, expect, it } from "bun:test";
import { DEFAULT_LOCALE } from "@app/types";
import type { BroadcastDTO } from "@app/types/modules/broadcasts/dto";
import type { OrganizationDTO } from "@app/types/modules/organizations/dto";
import { Hono } from "hono";
import { created, parsingAnswers, respond, routeKeyOf } from "../../../src/common/respond";

const organization: OrganizationDTO = {
  id: "0b6f1c8e-6d3f-4f7a-9a51-2a1e8c0f3b10",
  name: "Acme",
  slug: "acme",
  logo: null,
  revision: 1,
};

/** A fault is answered with its message. */
function appWith(prefix: string, register: (routes: Hono) => void) {
  const routes = new Hono();
  register(routes);
  const app = new Hono();
  app.route(prefix, routes);
  app.onError((error, c) => c.text(error.message, 500));
  return app;
}

describe("respond", () => {
  it("names the operation a request was routed to as API_ROUTES does", async () => {
    const app = appWith("/api/v1/organization", (routes) =>
      routes.get("/", (c) => c.text(routeKeyOf(c))),
    );
    expect(await (await app.request("/api/v1/organization")).text()).toBe(
      "GET /api/v1/organization",
    );
    const head = await app.request("/api/v1/organization", { method: "HEAD" });
    expect(head.status).toBe(200);
  });

  it("names a path parameter as API_ROUTES does", async () => {
    const app = appWith("/api/v1/planted", (routes) =>
      routes.get("/:id", (c) => c.text(routeKeyOf(c))),
    );
    expect(await (await app.request("/api/v1/planted/x")).text()).toBe("GET /api/v1/planted/{id}");
  });

  it("answers at the status its operation's entry says, and 204 with no body", async () => {
    const app = appWith("/api/v1", (routes) => {
      routes.get("/organization", (c) =>
        respond(c, "GET /api/v1/organization", { data: organization }),
      );
      routes.post("/webhooks/assemblyai", (c) =>
        respond(c, "POST /api/v1/webhooks/assemblyai", null),
      );
    });
    const read = await app.request("/api/v1/organization");
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ data: organization });
    const received = await app.request("/api/v1/webhooks/assemblyai", { method: "POST" });
    expect(received.status).toBe(204);
    expect(await received.text()).toBe("");
  });

  it("refuses to answer for another operation than the route's", async () => {
    const app = appWith("/api/v1/organization", (routes) =>
      routes.patch("/", (c) => respond(c, "GET /api/v1/organization", { data: organization })),
    );
    const answer = await app.request("/api/v1/organization", { method: "PATCH" });
    expect(answer.status).toBe(500);
    expect(await answer.text()).toBe(
      "The route PATCH /api/v1/organization answers as GET /api/v1/organization",
    );
  });

  // A creation of the template's own: a platform admin's broadcast.
  const by = { userId: null, label: null, at: "2026-01-01T00:00:00.000Z" };
  const broadcast: BroadcastDTO = {
    id: "0b6f1c8e-6d3f-4f7a-9a51-2a1e8c0f3b11",
    status: "draft",
    copy: { [DEFAULT_LOCALE]: { title: "T", body: "B" } },
    link: null,
    channels: ["in_app"],
    target: {
      kind: "everyone",
      organizationId: null,
      userId: null,
      segment: null,
      platforms: [],
      locales: [],
    },
    sendAt: null,
    created: by,
    scheduled: null,
    cancelled: null,
    sentAt: null,
    recipients: 0,
    counts: [],
    revision: 1,
  };

  it("answers a creation 201 with the Location of what it created", async () => {
    const app = appWith("/api/v1/admin/broadcasts", (routes) =>
      routes.post("/", (c) =>
        created(
          c,
          "POST /api/v1/admin/broadcasts",
          { data: broadcast },
          "/api/v1/admin/broadcasts/x",
        ),
      ),
    );
    const answer = await app.request("/api/v1/admin/broadcasts", { method: "POST" });
    expect(answer.status).toBe(201);
    expect(answer.headers.get("location")).toBe("/api/v1/admin/broadcasts/x");
    expect(await answer.json()).toEqual({ data: broadcast });
  });
});

describe("parsingAnswers", () => {
  /** Its schema is read after. */
  const answering = (body: unknown) => {
    const app = new Hono();
    app.use("/api/v1/*", parsingAnswers);
    app.get("/api/v1/me", (c) => c.json(body as object));
    app.onError((error, c) => c.json({ fault: error.message }, 500));
    return app;
  };

  it("lets through a success its operation's schema reads, and faults one it refuses", async () => {
    const profile = {
      id: "0b0c8f8e-3a9d-4c1e-9f2a-6d1e2b3c4d5e",
      name: "Olive",
      email: "olive@example.test",
      image: null,
      emailVerified: true,
      role: "user",
      locale: "fr",
      activeOrganizationId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      revision: 1,
    };
    expect((await answering({ data: profile }).request("/api/v1/me")).status).toBe(200);
    // A Date written as a number, as a cast would let through.
    const drifted = await answering({ data: { ...profile, createdAt: 1767225600000 } }).request(
      "/api/v1/me",
    );
    expect(drifted.status).toBe(500);
    expect(((await drifted.json()) as { fault: string }).fault).toContain("data.createdAt");
  });

  it("faults a success carrying a field its schema does not name, which Zod would strip unseen", async () => {
    const profile = {
      id: "0b0c8f8e-3a9d-4c1e-9f2a-6d1e2b3c4d5e",
      name: "Olive",
      email: "olive@example.test",
      image: null,
      emailVerified: true,
      role: "user",
      locale: "fr",
      activeOrganizationId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      revision: 1,
    };
    // A mapper that spread a row, so a column reaches the wire.
    const leaked = await answering({
      data: { ...profile, passwordHash: "secret" },
      extra: 1,
    }).request("/api/v1/me");
    expect(leaked.status).toBe(500);
    const { fault } = (await leaked.json()) as { fault: string };
    expect(fault).toContain("data.passwordHash");
    expect(fault).toContain("extra");
  });
});
