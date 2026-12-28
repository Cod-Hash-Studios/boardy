import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { filesIn } from "@app/testing/files";
import { runsCall } from "@app/testing/test-calls";
import { API_ROUTES, type RouteEntry } from "@app/types";
import { z } from "zod";
import { OPEN_AUTH_PATHS } from "../../src/modules/auth/endpoints";
import type { Expectation, IsolationSuite } from "../helpers/isolation";
import { API_ROOT } from "../helpers/paths";

/**
 * Requires an isolation case (`helpers/isolation.ts`) for every `inOrganization()`
 * or `forPlatformAdmin()` operation, and for every Better Auth organization
 * endpoint `OPEN_AUTH_PATHS` opens. A platform admin case's insider is the admin.
 */

/** Organization endpoints that need no case, each with the reason. */
const EXEMPT_AUTH_PATHS: Record<string, string> = {
  "/organization/create":
    "names no existing organization, member or invitation: it makes a new one, owned by the caller",
};

/**
 * Operations outside an organization that read no row by a sent id. Every other
 * such operation has a case, with two persons standing for the two organizations.
 */
export const NO_ROWS_BY_SENT_ID: Record<string, string> = {
  "GET /api/v1/config": "the deployment's public configuration, no row",
  "GET /api/v1/me": "the caller's own account, named by their session",
  "PATCH /api/v1/me": "the caller's own account, named by their session",
  "GET /api/v1/landing": "where the caller lands, read from their own memberships and shares",
  "GET /api/v1/public/invitation-address":
    "an invitation's id is the secret of the link mailed to its address alone: it answers that address, nothing of its organization (access.test.ts)",
  "GET /api/v1/public/board":
    "a public link's token is the secret of one board's address: it answers that board alone, whatever organization holds it, and no id sent names another (boards.test.ts, BRD-41)",
  "GET /api/v1/public/prototype":
    "a publication's token is the secret of one prototype's address: it answers that prototype alone, and no id sent names another (publications.test.ts, BRD-71)",
  "GET /api/v1/public/proposals":
    "a client's link's token is the secret of some places of one board: it answers those places alone, and no id sent names another (proposals-client.test.ts, PRP-19)",
  "POST /api/v1/public/proposals/opinions":
    "a client's link's token is the secret of some places of one board: a proposal outside them is refused as none (proposals-client.test.ts, PRP-20)",
  "GET /api/v1/lapsed-invitations/{id}":
    "an invitation id sent is looked for among those addressed to the caller's own address alone (access.test.ts)",
  "GET /api/v1/connector-client":
    "a client id carries its client whole under our signature: no row is read (mcp-oauth.test.ts)",
  "GET /api/v1/onboarding": "the caller's own form, read from their account and their own address",
  "POST /api/v1/onboarding":
    "the caller's own account; an invitation id sent is looked for among those waiting for the caller's own address alone",
  "GET /api/v1/start": "the caller's own start, named by their session (start.test.ts)",
  "POST /api/v1/start": "makes the caller's own organization, project and board; no id is sent",
  "PATCH /api/v1/start":
    "the caller's own start, named by their session: the ids sent are its references' own, read as no row's (start.test.ts)",
  "DELETE /api/v1/start": "the caller's own start, named by their session (start.test.ts)",
  "GET /api/v1/hosted-agent": "the caller's own agent, named by their session (hosted.test.ts)",
  "POST /api/v1/hosted-agent/sign-in": "the caller's own agent; no id is sent",
  "POST /api/v1/hosted-agent/sign-in/code": "the caller's own sign-in; no id is sent",
  "DELETE /api/v1/hosted-agent": "the caller's own agent and links, named by their session",
  "DELETE /api/v1/hosted-agent/runs/{id}":
    "the caller's own turn on the board sent, looked for under their own name alone: no row is read (hosted.test.ts)",
  "GET /api/v1/notifications": "the caller's own inbox, named by their session",
  "GET /api/v1/notifications/summary": "the caller's own inbox, named by their session",
  "GET /api/v1/notifications/preferences": "the caller's own choices, named by their session",
  "PATCH /api/v1/notifications/preferences": "the caller's own choices, named by their session",
  "POST /api/v1/stats/views": "writes a visit's counts, reads no row",
  "POST /api/v1/stats/events": "writes an event's counts, reads no row",
  "POST /api/v1/live/moves":
    "a move names its tab by the key its room signed, which names the organization too: it reads no row, and writes the tab's own context in that organization alone (live.test.ts)",
  "POST /api/v1/public/board/presence":
    "a public link's token is the secret of one board's address: its reader is told to that board's room alone, and no id sent names another (live.test.ts, BRD-41)",
  "POST /api/v1/edit-requests":
    "a public link's token is the secret of one board's address: its request reaches who may share that board alone, and no id sent names another (edit-requests.test.ts, SHR-13)",
  "POST /api/v1/public/board/moves":
    "a public link's token is the secret of one board's address: its reader's cursor reaches that board's room alone, and the page it names is only drawn by who is on it (live.test.ts, BRD-08)",
  "POST /api/v1/public/notifications/unsubscribe":
    "a signed token names its person and type; one forged or altered is refused (email-channel.test.ts)",
  "POST /api/v1/webhooks/resend": "signed by the vendor, which names its own email's id",
  // The AI module's, which stays when the example is removed.
  "POST /api/v1/webhooks/assemblyai": "signed by the vendor, which names its own transcript's id",
};

interface Declaration {
  file: string;
  name: string;
  suite: IsolationSuite<unknown>;
}

async function declarations(): Promise<Declaration[]> {
  const found: Declaration[] = [];
  for (const file of await filesIn("tests/**/*.isolation.ts", { cwd: API_ROOT })) {
    const exported = (await import(join(API_ROOT, file))) as Record<string, unknown>;
    for (const [name, value] of Object.entries(exported)) {
      if (typeof value === "object" && value !== null && "cases" in value) {
        found.push({ file, name, suite: value as IsolationSuite<unknown> });
      }
    }
  }
  return found;
}

const pathOf = (operation: string) => operation.slice(operation.indexOf(" ") + 1);

const AUTH_PREFIX = "/api/auth";

/** Keyed by operation for `/api/v1`, by path for Better Auth. */
function required(routes: Readonly<Record<string, RouteEntry>> = API_ROUTES): {
  api: string[];
  auth: string[];
} {
  const api = Object.entries(routes)
    .filter(
      ([key, entry]) =>
        entry.tenancy === "organization" ||
        entry.tenancy === "platform" ||
        !(key in NO_ROWS_BY_SENT_ID),
    )
    .map(([key]) => key);
  const auth = Object.keys(OPEN_AUTH_PATHS)
    .filter((path) => path.startsWith("/organization/") && !(path in EXEMPT_AUTH_PATHS))
    .map((path) => `${AUTH_PREFIX}${path}`);
  return { api: api.sort(), auth: auth.sort() };
}

describe("cross-organization isolation coverage", () => {
  it("finds the declarations, each run by the test beside it", async () => {
    const found = await declarations();
    expect(found.length).toBeGreaterThan(0);
    const unrun: string[] = [];
    for (const { file, name } of found) {
      const test = join(dirname(file), `${basename(file, ".isolation.ts")}.test.ts`);
      let source = "";
      try {
        source = readFileSync(join(API_ROOT, test), "utf8");
      } catch {
        // Missing: reported below.
      }
      if (!runsCall(test, source, "describeIsolation", name))
        unrun.push(`${file}: ${name} in ${test}`);
    }
    expect(unrun).toEqual([]);
  });

  it("reads a declaration as run only by a call that runs", () => {
    const run = (source: string) => runsCall("planted.test.ts", source, "describeIsolation", "a");
    expect(run("describeIsolation(a);")).toBe(true);
    expect(run('describe("m", () => {\n  describeIsolation(a, () => {});\n});')).toBe(true);
    expect(
      [
        "// describeIsolation(a);",
        'const text = "describeIsolation(a)";',
        "if (enabled) describeIsolation(a);",
        "function later() {\n  describeIsolation(a);\n}",
        'describe.skip("m", () => {\n  describeIsolation(a);\n});',
        "describeIsolation(another);",
      ].map(run),
    ).toEqual([false, false, false, false, false, false]);
  });

  it("has a case for every operation on an organization's rows", async () => {
    const covered = new Set(
      (await declarations()).flatMap(({ suite }) => suite.cases.map((c) => c.operation)),
    );
    const coveredAuthPaths = new Set(
      [...covered].map(pathOf).filter((p) => p.startsWith(AUTH_PREFIX)),
    );
    const { api, auth } = required();
    const missing = [
      ...api.filter((key) => !covered.has(key)),
      ...auth.filter((path) => !coveredAuthPaths.has(path)),
    ];
    expect(missing).toEqual([]);
  });

  it("covers no operation that does not reach an organization's rows", async () => {
    // A case for a deleted or misnamed route would look like coverage and prove nothing.
    const { api, auth } = required();
    const known = new Set([...api, ...auth]);
    const stray = (await declarations())
      .flatMap(({ file, suite }) => suite.cases.map((c) => ({ file, operation: c.operation })))
      .filter(({ operation }) => !known.has(operation) && !known.has(pathOf(operation)))
      .map(({ file, operation }) => `${file}: ${operation}`);
    expect(stray).toEqual([]);
  });

  it("names the audit entry of every write on an organization's rows", async () => {
    const writes = new Set(
      Object.entries(API_ROUTES as Record<string, RouteEntry>)
        // A stream writes no audited row; its trace is on the AI ledger (`items-draft.test.ts`).
        .filter(
          ([key, entry]) =>
            entry.tenancy === "organization" && !key.startsWith("GET ") && !("stream" in entry),
        )
        .map(([key]) => key),
    );
    const cases = (await declarations()).flatMap(({ suite }) => suite.cases);
    const unaudited = cases
      .filter((c) => writes.has(c.operation) && !c.audits)
      .map((c) => `${c.operation}${c.variant ? ` (${c.variant})` : ""}`);
    const stray = cases.filter((c) => c.audits && !writes.has(c.operation)).map((c) => c.operation);
    expect({ unaudited, stray }).toEqual({ unaudited: [], stray: [] });
  });

  it("asks a case of an operation a platform admin reads across organizations, and of one outside an organization that reads a row by a sent id", () => {
    const routes: Record<string, RouteEntry> = {
      "GET /api/v1/planted": { status: 200, data: z.object({}), tenancy: "platform" },
      "GET /api/v1/planted/mine/{id}": { status: 200, data: z.object({}), tenancy: "person" },
      "GET /api/v1/public/planted/{id}": { status: 200, data: z.object({}), tenancy: "public" },
      "GET /api/v1/me": { status: 200, data: z.object({}), tenancy: "person" },
    };
    expect(required(routes).api).toEqual([
      "GET /api/v1/planted",
      "GET /api/v1/planted/mine/{id}",
      "GET /api/v1/public/planted/{id}",
    ]);
  });

  it("exempts only operations that exist, outside an organization", () => {
    const routes = API_ROUTES as Record<string, RouteEntry>;
    const stale = Object.keys(NO_ROWS_BY_SENT_ID).filter(
      (key) =>
        !(key in routes) ||
        routes[key]?.tenancy === "organization" ||
        routes[key]?.tenancy === "platform",
    );
    expect(stale).toEqual([]);
  });

  it("types a refusal on /api/v1 as a 404 with a not-found code, never a 403", () => {
    const kept: Expectation<unknown> = { refuses: { status: 404, code: "NOT_FOUND" } };
    // @ts-expect-error a 403 tells the outsider the row exists, whatever code it carries
    const leaked: Expectation<unknown> = { refuses: { status: 403, code: "NOT_FOUND" } };
    // @ts-expect-error a 404 answers a not-found code, never another
    const miscoded: Expectation<unknown> = { refuses: { status: 404, code: "FORBIDDEN" } };
    expect([kept, leaked, miscoded].length).toBe(3);
  });

  it("exempts only endpoints that are open", () => {
    const stale = Object.keys(EXEMPT_AUTH_PATHS).filter((path) => !(path in OPEN_AUTH_PATHS));
    expect(stale).toEqual([]);
  });
});
