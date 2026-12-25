import { describe, expect, it } from "bun:test";
import { peerPerTest } from "@app/testing/peer";
import { API_ROUTES, ORGANIZATION_HEADER, pathOf } from "@app/types";
import { createApiClient, organizationHeaders } from "../src/transport";

const A = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";

const paths = (inOrganization: boolean) =>
  Object.entries(API_ROUTES)
    .filter(([, entry]) => (entry.tenancy === "organization") === inOrganization)
    .map(([key]) =>
      pathOf(key.slice(key.indexOf(" ") + 1), new Proxy({}, { get: () => ID }) as never),
    );

describe("organizationHeaders", () => {
  it("names the organization shown on every operation of an organization's", () => {
    expect(paths(true).length).toBeGreaterThan(0);
    for (const path of paths(true))
      expect({ path, headers: organizationHeaders(path, A) }).toEqual({
        path,
        headers: { [ORGANIZATION_HEADER]: A },
      });
    // An undeclared path names it too, so the API refuses rather than guesses.
    expect(organizationHeaders("/api/v1/me/sessions", A)).toEqual({ [ORGANIZATION_HEADER]: A });
  });

  it("names none on an operation outside any organization: a person's own, the profile's read among them", () => {
    for (const path of paths(false))
      expect({ path, headers: organizationHeaders(path, A) }).toEqual({ path, headers: {} });
    expect(organizationHeaders("/api/v1/me", A)).toEqual({});
    expect(organizationHeaders(`/api/v1/devices/${ID}`, A)).toEqual({});
    expect(organizationHeaders(`/api/v1/notifications/${ID}/delivered`, A)).toEqual({});
    // The query string is not the path.
    expect(organizationHeaders("/api/v1/me?fresh=1", A)).toEqual({});
  });

  it("names none while the client shows none", () => {
    expect(organizationHeaders("/api/v1/items", null)).toEqual({});
  });
});

describe("createApiClient", () => {
  const peer = peerPerTest();

  it("names the organization its screens show, and hands a 401 and an organization gone to the app, by the one it named", async () => {
    const named: (string | null)[] = [];
    const origin = await peer((request) => {
      named.push(request.headers.get(ORGANIZATION_HEADER));
      const { pathname } = new URL(request.url);
      return pathname === "/api/v1/me"
        ? Response.json({ code: "UNAUTHORIZED" }, { status: 401 })
        : Response.json({ code: "NO_ACTIVE_ORGANIZATION" }, { status: 403 });
    });
    const heard: string[] = [];
    const client = createApiClient({
      url: (path) => `${origin}${path}`,
      timeoutMs: 2_000,
      onSessionGone: () => heard.push("session gone"),
    });
    client.onOrganizationGone((organizationId) => heard.push(`gone: ${organizationId}`));
    client.showOrganization("org-a");
    await client.get("/api/v1/audit");
    await client.get("/api/v1/me");
    // A write names the one it was made in, whatever the screens show since.
    client.showOrganization("org-b");
    await client.post("/api/v1/items", {}, { organization: "org-a" });
    expect(named).toEqual(["org-a", null, "org-a"]);
    expect(heard).toEqual(["gone: org-a", "session gone", "gone: org-a"]);
  });

  it("sends nothing of an organization's while it shows none, which the API would answer in the session's", async () => {
    const reached: string[] = [];
    const origin = await peer((request) => {
      reached.push(new URL(request.url).pathname);
      return Response.json({ data: null });
    });
    const client = createApiClient({ url: (path) => `${origin}${path}`, timeoutMs: 2_000 });
    const heard: string[] = [];
    client.onOrganizationGone((organizationId) => heard.push(organizationId));
    const refused = {
      data: null,
      error: expect.objectContaining({ status: 403, code: "NO_ACTIVE_ORGANIZATION" }),
    };
    expect(await client.post("/api/v1/projects", { name: "a" })).toEqual(refused);
    expect(await client.stream("/api/v1/realtime", {})).toEqual(refused);
    // A write made on a page that showed none, whatever is shown since.
    client.showOrganization("org-a");
    expect(await client.post("/api/v1/projects", {}, { organization: null })).toEqual(refused);
    // A person's own operation needs none.
    client.showOrganization(null);
    expect((await client.get("/api/v1/me")).error).toBeNull();
    expect(reached).toEqual(["/api/v1/me"]);
    expect(heard).toEqual([]);
  });
});
