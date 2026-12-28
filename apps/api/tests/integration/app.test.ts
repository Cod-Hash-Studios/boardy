import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { API_ROUTES, type ApiError, type RouteEntry } from "@app/types";
import { isRequestId, REQUEST_ID_MAX_LENGTH } from "@app/utils/request-id";
import fc from "fast-check";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { createApp, OUTSIDE_THE_CONTRACT } from "../../src/app";
import { AppError } from "../../src/common/errors";
import { errorResponses } from "../../src/common/openapi";
import { mountedHandler } from "../../src/modules/routing";
import { expectFail } from "../helpers/assertions";
import { clearTestUser, signInMember } from "../helpers/auth-mock";
import { resetDb } from "../helpers/db";
import { removeMembership } from "../helpers/factories";
import { DELETE, GET, POST, PUT, withAuth } from "../helpers/request";
import { createTestApp } from "../helpers/test-app";

const app = createTestApp();

/**
 * Served routes that are neither in `API_ROUTES` nor in `OUTSIDE_THE_CONTRACT`,
 * and declarations no longer served. A raw route skips `mount()`'s guards, document and answer checks.
 */
function outsideTheContract(served: { method: string; path: string }[]): string[] {
  const keys = new Set(
    served
      .filter((route) => route.method !== "ALL")
      .map((route) => `${route.method} ${route.path.replace(/:(\w+)/g, "{$1}")}`),
  );
  const declared = new Set([...Object.keys(API_ROUTES), ...Object.keys(OUTSIDE_THE_CONTRACT)]);
  return [
    ...[...keys].filter((key) => !declared.has(key)).map((key) => `${key} is served undeclared`),
    ...Object.keys(OUTSIDE_THE_CONTRACT)
      .filter((key) => !keys.has(key))
      .map((key) => `${key} is declared and not served: remove it`),
  ];
}

describe("every route is an operation of the contract or declared outside it", () => {
  it("finds a route mounted by hand, and a declaration nothing serves", () => {
    const planted = new Hono();
    planted.get("/api/v1/planted/:id/raw", (c) => c.text("raw"));
    expect(outsideTheContract(planted.routes)).toContain(
      "GET /api/v1/planted/{id}/raw is served undeclared",
    );
    expect(outsideTheContract(planted.routes)).toContain(
      "GET /health/live is declared and not served: remove it",
    );
  });

  it("holds the application's routes to API_ROUTES and OUTSIDE_THE_CONTRACT", () => {
    expect(outsideTheContract(app.routes)).toEqual([]);
  });

  it("serves the metrics route, declared outside the contract, once MONITOR_TOKEN is set", () => {
    const monitored = createApp({ logger: false, monitorToken: "m".repeat(32) });
    expect(Object.keys(OUTSIDE_THE_CONTRACT)).toContain("GET /internal/metrics");
    expect(outsideTheContract(monitored.routes)).toEqual([]);
  });

  it("serves the monitor' Stats route, declared outside the contract, once MONITOR_STATS_KEY is set", () => {
    const watched = createApp({ logger: false, statsKey: "s".repeat(32) });
    expect(Object.keys(OUTSIDE_THE_CONTRACT)).toContain("GET /internal/stats");
    expect(outsideTheContract(watched.routes)).toEqual([]);
  });
});

/**
 * Operations served by a handler `mount()` did not register, or an organization
 * operation without a membership guard. The guard's refusal of a former member is proven once below.
 */
function servedOutsideMount(
  served: { method: string; path: string; handler: unknown }[],
): string[] {
  const routes = API_ROUTES as Readonly<Record<string, RouteEntry>>;
  const byKey = new Map<string, unknown[]>();
  for (const route of served) {
    if (route.method === "ALL") continue;
    const key = `${route.method} ${route.path.replace(/:(\w+)/g, "{$1}")}`;
    if (key in routes) byKey.set(key, [...(byKey.get(key) ?? []), route.handler]);
  }
  return [...byKey].flatMap(([key, handlers]) => [
    ...(handlers.every((handler) => mountedHandler(handler).mounted)
      ? []
      : [`${key} is served by a handler mount() did not register`]),
    ...(routes[key]?.tenancy === "organization" &&
    !handlers.some((handler) => mountedHandler(handler).membership)
      ? [`${key} acts in an organization with no membership guard`]
      : []),
    ...(routes[key]?.tenancy === "organization" &&
    !handlers.some((handler) => mountedHandler(handler).agent)
      ? [`${key} acts in an organization with no agent guard`]
      : []),
  ]);
}

/**
 * `read` opens a route to any link within its scope, with no capability: a write's entry names
 * the capability that opens it instead, but a stream's, which `listens()` (`agent-door.md`, §2.1).
 */
function readOnAWrite(routes: Readonly<Record<string, RouteEntry>>): string[] {
  return Object.entries(routes)
    .filter(
      ([key, entry]) =>
        entry.tenancy === "organization" &&
        entry.agent === "read" &&
        !key.startsWith("GET ") &&
        !("live" in entry && entry.live === true),
    )
    .map(([key]) => `${key} opens a write to every link: name the capability that opens it`);
}

describe("an entry's agent field", () => {
  it("finds read on a planted write, and lets it on a read and a stream", () => {
    const planted = {
      "PUT /api/v1/planted/{id}": { status: 204, tenancy: "organization", agent: "read" },
      "GET /api/v1/planted/{id}": { status: 204, tenancy: "organization", agent: "read" },
      "POST /api/v1/planted/live": {
        status: 200,
        stream: {},
        live: true,
        tenancy: "organization",
        agent: "read",
      },
      "POST /api/v1/planted": { status: 204, tenancy: "organization", agent: "write_screens" },
    } as unknown as Record<string, RouteEntry>;
    expect(readOnAWrite(planted)).toEqual([
      "PUT /api/v1/planted/{id} opens a write to every link: name the capability that opens it",
    ]);
  });

  it("holds API_ROUTES to it", () => {
    expect(readOnAWrite(API_ROUTES as Readonly<Record<string, RouteEntry>>)).toEqual([]);
  });
});

describe("an Authorization header on a person's route", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  it("belongs to the agent door, never the session beside it: 401", async () => {
    await signInMember();
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(200);
    const { status, raw } = await GET(
      app,
      "/api/v1/me",
      withAuth({ headers: { authorization: `Bearer cb_${"a".repeat(43)}` } }),
    );
    expect(status).toBe(401);
    expect(raw.headers.get("www-authenticate")).toBe('Bearer realm="api"');
  });
});

describe("every operation is served by mount(), an organization's behind its membership guard", () => {
  it("finds a route mounted by hand at an operation's path", () => {
    const planted = new Hono();
    planted.get("/api/v1/organization", (c) => c.text("raw"));
    expect(servedOutsideMount(planted.routes)).toEqual([
      "GET /api/v1/organization is served by a handler mount() did not register",
      "GET /api/v1/organization acts in an organization with no membership guard",
      "GET /api/v1/organization acts in an organization with no agent guard",
    ]);
  });

  it("holds the application's routes to it", () => {
    expect(servedOutsideMount(app.routes)).toEqual([]);
  });
});

describe("a former member, whose session still names the organization", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  // The two membership guards: an operation for any member, and one an act reserves.
  for (const operation of ["/api/v1/organization", "/api/v1/audit"])
    it(`is refused GET ${operation} by the membership guard itself, not by a role`, async () => {
      const { user, org } = await signInMember();
      await removeMembership(user.id, org.id);
      const { status, json } = await GET(app, operation, withAuth());
      expect(status).toBe(403);
      expectFail(json, "NO_ACTIVE_ORGANIZATION");
    });
});

describe("application shell", () => {
  it("answers /health/live unconditionally and /health with the database status", async () => {
    const live = await GET<{ status: string }>(app, "/health/live");
    expect(live.status).toBe(200);
    const ready = await GET<{ status: string; db: string }>(app, "/health");
    expect(ready.status).toBe(200);
    expect(ready.json).toMatchObject({ status: "ok", db: "up" });
  });

  it("answers readiness 503 and liveness 200 once a stop has begun", async () => {
    // Shutdown sets this first, so the platform stops routing before the listener closes.
    const stopping = createApp({ logger: false, draining: () => true });
    expect((await GET(stopping, "/health")).status).toBe(503);
    expect((await GET(stopping, "/health/ready")).status).toBe(503);
    expect((await GET(stopping, "/health/live")).status).toBe(200);
  });

  it("answers unknown routes with Problem Details, not HTML", async () => {
    const { status, json, raw } = await GET(app, "/api/does-not-exist");
    expect(status).toBe(404);
    expect(raw.headers.get("content-type")).toBe("application/problem+json");
    expectFail(json, "NOT_FOUND");
  });

  it("names an error's occurrence by the request id the API logged it under", async () => {
    const minted = await GET<ApiError>(app, "/api/does-not-exist");
    const id = minted.raw.headers.get("x-request-id");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(minted.json.instance).toBe(`urn:uuid:${id}`);
    expect(minted.json.requestId).toBe(id ?? "");

    // A client's own id that is no UUID names no URN; it still names the occurrence.
    const traced = await GET<ApiError>(app, "/api/does-not-exist", {
      headers: { "x-request-id": "trace-123" },
    });
    expect(traced.json.requestId).toBe("trace-123");
    expect(traced.json).not.toHaveProperty("instance");
  });

  it("answers a method a path does not serve 405, with the methods it does in Allow", async () => {
    const { status, json, raw } = await PUT(app, "/api/v1/organization", {});
    expect(status).toBe(405);
    expectFail(json, "METHOD_NOT_ALLOWED");
    expect(raw.headers.get("allow")).toBe("GET, HEAD, PATCH, OPTIONS");
    const read = await DELETE(app, "/api/v1/audit");
    expect(read.status).toBe(405);
    expect(read.raw.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
  });

  it("answers OPTIONS on a path it serves 204, with the methods in Allow", async () => {
    const raw = await app.request("/api/v1/audit", { method: "OPTIONS" });
    expect(raw.status).toBe(204);
    expect(raw.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
  });

  it("still answers a path it does not serve 404, whatever the method", async () => {
    const { status, raw } = await PUT(app, "/api/v1/nothing-here", {});
    expect(status).toBe(404);
    expect(raw.headers.get("allow")).toBeNull();
    expect((await app.request("/api/v1/nothing-here", { method: "OPTIONS" })).status).toBe(404);
  });

  it("tags every response with a request id and baseline security headers", async () => {
    const { raw } = await GET(app, "/health");
    expect(raw.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(raw.headers.get("x-content-type-options")).toBe("nosniff");
    // The web origin owns HSTS and frame options; relaying them would poison staging domains.
    expect(raw.headers.get("strict-transport-security")).toBeNull();
    expect(raw.headers.get("x-frame-options")).toBeNull();
  });

  it("echoes a client-provided request id so logs can be correlated", async () => {
    const { raw } = await GET(app, "/health", { headers: { "x-request-id": "trace-123" } });
    expect(raw.headers.get("x-request-id")).toBe("trace-123");
  });

  /** `hono/request-id` must apply the pattern the log contract publishes (`@app/utils/request-id`). */
  it("keeps an incoming id exactly when the contract's pattern holds it", async () => {
    const character = fc.constantFrom(..."aZ09_=-.: /;é");
    const ids = fc.oneof(
      fc.string({ unit: character, minLength: 0, maxLength: 8 }),
      fc
        .integer({ min: REQUEST_ID_MAX_LENGTH - 1, max: REQUEST_ID_MAX_LENGTH + 1 })
        .map((length) => "a".repeat(length)),
    );
    await fc.assert(
      fc.asyncProperty(ids, async (incoming) => {
        const raw = await app.request("/health/live", { headers: { "x-request-id": incoming } });
        expect(raw.headers.get("x-request-id") === incoming).toBe(isRequestId(incoming));
      }),
      { numRuns: 200 },
    );
  });

  it("marks API responses as non-cacheable", async () => {
    const { raw } = await GET(app, "/api/v1/config");
    expect(raw.headers.get("cache-control")).toBe("private, no-store");
  });

  it("rejects oversized bodies with 413 in the ApiError shape", async () => {
    const { status, json } = await POST(app, "/api/does-not-exist", {
      blob: "x".repeat(70 * 1024),
    });
    expect(status).toBe(413);
    expectFail(json, "PAYLOAD_TOO_LARGE");
  });

  /** A cross-site page can POST a form or text/plain body without a preflight, so it must reach no handler. */
  it("refuses a cross-site form or text/plain body for its type, 415, before any route", async () => {
    for (const type of ["application/x-www-form-urlencoded", "text/plain", "multipart/form-data"]) {
      const res = await app.request("http://localhost/api/v1/audit", {
        method: "POST",
        headers: { "content-type": type, origin: "https://evil.example" },
        body: '{"title":"T","body":"B"}',
      });
      expect({ type, status: res.status }).toEqual({ type, status: 415 });
      expectFail(await res.json(), "UNSUPPORTED_MEDIA_TYPE");
    }
  });

  it("answers a text/plain body without an Origin 415, the fault it has, not 403", async () => {
    const res = await app.request("http://localhost/api/v1/audit", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "hello",
    });
    expect(res.status).toBe(415);
    expectFail(await res.json(), "UNSUPPORTED_MEDIA_TYPE");
  });

  it("takes a write from an origin the app had before, as from its own, and from no other", async () => {
    const moved = createApp({
      logger: false,
      appOrigins: ["https://new.example", "https://old.example"],
    });
    const from = async (origin: string) =>
      (
        await moved.request("http://localhost/api/v1/me", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", origin },
        })
      ).status;
    expect(await from("https://new.example")).not.toBe(403);
    expect(await from("https://old.example")).not.toBe(403);
    expect(await from("https://old.example.evil.example")).toBe(403);
  });

  it("rejects a body-less form post from an untrusted origin (CSRF)", async () => {
    const res = await app.request("http://localhost/api/v1/me", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://evil.example",
      },
    });
    expect(res.status).toBe(403);
    expectFail(await res.json(), "FORBIDDEN");
  });

  it("lets body-less DELETE/PUT/PATCH from native clients through the CSRF guard", async () => {
    // No Content-Type, no Origin, no Sec-Fetch-Site: what a mobile app sends on
    // DELETE. A browser cannot issue these cross-site without a CORS preflight.
    for (const method of ["DELETE", "PUT", "PATCH"]) {
      const res = await app.request("http://localhost/api/does-not-exist", { method });
      expect(res.status).toBe(404);
    }
  });

  it("still guards a body-less POST, which a browser can send cross-site silently", async () => {
    const res = await app.request("http://localhost/api/does-not-exist", { method: "POST" });
    expect(res.status).toBe(403);
  });

  it("lets JSON requests through the CSRF guard", async () => {
    // 404 rather than 403: the guard passed and no route matched.
    const { status } = await POST(app, "/api/does-not-exist", { a: 1 });
    expect(status).toBe(404);
  });

  it("lets Apple's form post to its sign-in callback through, and no other provider's", async () => {
    const post = (provider: string) =>
      app.request(`http://localhost/api/auth/callback/${provider}`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: "https://appleid.apple.com",
        },
        body: "code=c&state=s",
      });
    expect([403, 415]).not.toContain((await post("apple")).status);
    expect((await post("google")).status).toBe(415);
    expect((await post("apple/extra")).status).toBe(415);
  });
});

describe("the client address", () => {
  /**
   * `Bun.Server.requestIP()` resolves only the accepted request, so code that
   * rebuilds it before reading the peer gets `null`. A request with no forwarding header is the case to watch.
   */
  function probe() {
    const app = createTestApp();
    const seen: (string | null)[] = [];
    app.use("*", async (c, next) => {
      seen.push(c.req.raw.headers.get("x-forwarded-for"));
      return next();
    });
    return { app, seen };
  }

  const request = (headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/health", { headers: { "user-agent": "probe", ...headers } });

  /** Returns `null` for a rebuilt request, as Bun does, so a rebuild before reading the peer fails here. */
  const runtimeFor = (accepted: Request, peer: string) => ({
    requestIP: (r: Request) => (r === accepted ? { address: peer } : null),
  });

  const seenFrom = async (peer: string, headers: Record<string, string> = {}) => {
    const { app, seen } = probe();
    const accepted = request(headers);
    await app.fetch(accepted, runtimeFor(accepted, peer) as never);
    return seen[0];
  };

  it("uses the socket peer in development, with no proxy in front", async () => {
    expect(await seenFrom("::1")).toBe("::1");
  });

  it("uses the socket peer of a direct hit, never the header it sent", async () => {
    expect(await seenFrom("203.0.113.7", { "x-forwarded-for": "198.51.100.4" })).toBe(
      "203.0.113.7",
    );
  });

  it("keeps the address the edge appended, behind the web on the private network", async () => {
    expect(await seenFrom("10.0.3.4", { "x-forwarded-for": "6.6.6.6, 198.51.100.4" })).toBe(
      "198.51.100.4",
    );
  });

  it("has nothing to work with when the runtime is not passed through", async () => {
    // Hono fills `c.env` from the second argument. `index.ts` must forward it,
    // and no type checks that.
    const { app, seen } = probe();
    await app.fetch(request());
    expect(seen[0]).toBeNull();
  });
});

describe("the body limit bounds what is read, not only what is answered", () => {
  /**
   * The transport guard reads a non-JSON body in full, so `bodyLimit` must run
   * first. Both orders answer 4xx, so only the bytes pulled tell them apart.
   */
  function countingBody(totalBytes: number) {
    const chunk = new Uint8Array(16 * 1024).fill(65);
    let sent = 0;
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= totalBytes) {
          controller.close();
          return;
        }
        pulled += chunk.byteLength;
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    return { stream, bytesPulled: () => pulled };
  }

  it("answers a body that is not JSON 415 UNSUPPORTED_MEDIA_TYPE", async () => {
    const response = await createTestApp().fetch(
      new Request("http://localhost/api/v1/me", {
        method: "POST",
        headers: { "content-type": "text/plain", origin: "http://localhost:3000" },
        body: "hello",
      }),
    );
    expect(response.status).toBe(415);
    expectFail(await response.json(), "UNSUPPORTED_MEDIA_TYPE");
  });

  it("stops reading a non-JSON body at the limit instead of buffering it whole", async () => {
    const app = createTestApp();
    const { stream, bytesPulled } = countingBody(4 * 1024 * 1024);

    const response = await app.fetch(
      new Request("http://localhost/api/v1/me", {
        method: "POST",
        // Without `origin`, `hono/csrf` answers 403 before either middleware under test runs.
        headers: { "content-type": "text/plain", origin: "http://localhost:3000" },
        body: stream,
        // Required by the fetch spec for a streaming body.
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
    );

    // 413 when the limit runs first, 415 when the guard does: the status alone
    // does not prove the order.
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    // Bounded, not exact: the limit first reads about 112 KiB including
    // buffering, the guard first reads all 4 MiB.
    expect(bytesPulled()).toBeLessThan(512 * 1024);
  });
});

/** Whatever `NODE_ENV` the suite inherits, since the root `.env` sets `development`. */
describe("the tests' application refuses an undocumented code", () => {
  it("answers a code its operation's document does not list as a fault", async () => {
    const planted = createTestApp();
    planted.get(
      "/api/v1/planted-undocumented",
      describeRoute({ responses: errorResponses("VALIDATION_ERROR") }),
      () => {
        throw new AppError("User not found", "USER_NOT_FOUND");
      },
    );
    const quiet = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect((await GET(planted, "/api/v1/planted-undocumented")).status).toBe(500);
    } finally {
      quiet.mockRestore();
    }
  });
});
