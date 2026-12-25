import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { readFileSync } from "node:fs";
import { DOCUMENT_FILE, documentBreaks, recorded } from "@app/tooling/oasdiff";
import {
  API_ROUTES,
  APP_PLATFORM_HEADER,
  APP_VERSION_HEADER,
  type ApiRoute,
  apiErrorSchema,
  type ErrorCode,
  EVENT_STREAM,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  IF_MATCH_HEADER,
  ORGANIZATION_HEADER,
  PROBLEM_CONTENT_TYPE,
  type RouteAnswer,
  type RouteEntry,
  STATUS_OF,
  shownOnce,
  successSchemaOf,
  type WriteContract,
} from "@app/types";
import { PLATFORM_ADMIN_ROLE } from "@app/types/modules/auth/enums";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { z } from "zod";
import apiPackage from "../../package.json" with { type: "json" };
import { errorHandler, HANDLER_ANSWERS } from "../../src/common/error-handler";
import { AppError } from "../../src/common/errors";
import {
  answeringDocumented,
  CONTRACT_HEADERS,
  errorResponses,
  IDEMPOTENT_CODES,
  openApiHandler,
  problemSchemas,
  REVISION_CODES,
  successResponse,
} from "../../src/common/openapi";
import { validate } from "../../src/common/validator";
import { env } from "../../src/config/env";
import { auditLog, idempotencyKey, throttle } from "../../src/db/schema";
import { defineRoute } from "../../src/modules/idempotency";
import { fingerprintOf } from "../../src/modules/idempotency/service";
import type { HonoEnv } from "../../src/types";
import { clearTestUser, signInMember } from "../helpers/auth-mock";
import { draft } from "../helpers/broadcasts";
import { db, resetDb, simulateDbOutage } from "../helpers/db";
import { insertTestAgentLink, type insertTestUser } from "../helpers/factories";
import { DELETE, GET, PATCH, POST, withAuth } from "../helpers/request";
import { createTestApp } from "../helpers/test-app";

const app = createTestApp();
/** The replay test records answers by hand that match no operation's DTO, so their bodies are not parsed. */
const replaying = createTestApp({ parseAnswers: false });
type AnyApp = Parameters<typeof GET>[0];

interface Spec {
  openapi: string;
  info: { version: string };
  paths: Record<string, Record<string, { summary?: string; responses?: Record<string, unknown> }>>;
  components: { schemas: Record<string, unknown>; securitySchemes: Record<string, unknown> };
}

describe("GET /api/v1/openapi.json", () => {
  it("documents an agent's bearer beside the session, and on the routes an agent opens alone", async () => {
    const { json } = await GET<Spec>(app, "/api/v1/openapi.json");
    expect(json.components.securitySchemes.bearerAuth).toMatchObject({
      type: "http",
      scheme: "bearer",
    });
    const security = (key: string) => {
      const [method = "", path = ""] = key.split(" ");
      return (json.paths[path]?.[method.toLowerCase()] as { security?: unknown } | undefined)
        ?.security;
    };
    expect(security("GET /api/v1/boards/{id}")).toEqual([
      { sessionCookie: [] },
      { bearerAuth: [] },
    ]);
    expect(security("GET /api/v1/archives")).toBeUndefined();
    const unauthorized = (
      json.paths["/api/v1/boards/{id}"]?.get?.responses?.["401"] as {
        headers?: Record<string, { description?: string }>;
      }
    )?.headers?.["WWW-Authenticate"]?.description;
    expect(unauthorized).toContain('Bearer realm="api"');
  });

  it("documents the versioned module routes and nothing else", async () => {
    const { status, json } = await GET<Spec>(app, "/api/v1/openapi.json");
    expect(status).toBe(200);
    expect(json.openapi).toMatch(/^3\.1/);
    expect(Object.keys(json.paths)).toContain("/api/v1/me");
    const me = json.paths["/api/v1/me"];
    expect(me).toBeDefined();
    expect(me?.get?.summary).toBe("Current user profile");
    expect(me?.get?.responses).toHaveProperty("401");
    for (const path of Object.keys(json.paths)) {
      expect(path.startsWith("/api/v1/")).toBe(true);
      expect(path).not.toBe("/api/v1/openapi.json");
    }
    expect(json.info.version).toBe(apiPackage.version);
    expect(json.components.schemas).toHaveProperty("ApiError");
    expect(json.components.securitySchemes).toHaveProperty("sessionCookie");
  });

  it("describes an error by the schema the ApiError type is inferred from", async () => {
    const { json } = await GET<Spec>(app, "/api/v1/openapi.json");
    const generated = await problemSchemas();
    expect(Object.keys(generated)).toContain("ApiError");
    for (const [name, schema] of Object.entries(generated)) {
      expect(json.components.schemas[name]).toEqual(schema);
    }
  });

  it("answers errors the ApiError schema reads exactly, issues included", async () => {
    // A client is held to the bodies actually sent: a member the schema does not name fails the strict parse.
    await signInMember();
    const signedOut = await GET(app, "/api/v1/organization");
    const invalid = await GET(app, "/api/v1/audit?limit=none", withAuth());
    const missing = await GET(app, "/api/v1/nothing-here", withAuth());
    expect([signedOut.status, invalid.status, missing.status]).toEqual([401, 400, 404]);
    for (const { json } of [signedOut, invalid, missing]) {
      expect(apiErrorSchema.strict().safeParse(json).error).toBeUndefined();
    }
    expect(apiErrorSchema.parse(invalid.json).issues?.length).toBeGreaterThan(0);
  });

  it("names every error code under its own status, as Problem Details", async () => {
    const { json } = await GET<Spec>(app, "/api/v1/openapi.json");
    const misplaced: string[] = [];
    for (const [path, methods] of Object.entries(json.paths)) {
      for (const [method, operation] of Object.entries(methods)) {
        for (const [status, response] of Object.entries(operation.responses ?? {})) {
          if (Number(status) < 400) continue;
          const { description, content } = response as {
            description: string;
            content?: Record<string, unknown>;
          };
          expect(content).toHaveProperty([PROBLEM_CONTENT_TYPE]);
          for (const code of description.split(", ")) {
            if (String(STATUS_OF[code as ErrorCode]) !== status) {
              misplaced.push(`${method} ${path}: ${code} under ${status}`);
            }
          }
        }
      }
    }
    expect(misplaced).toEqual([]);
  });
});

async function documentedSchemaOf(answer: RouteAnswer): Promise<unknown> {
  const schema = successSchemaOf(answer);
  if (schema === null) return undefined;
  const resolved: Record<string, unknown> = {
    // As the document resolves a response: Zod's output, with objects closed.
    ...(await resolver(schema).toOpenAPISchema(undefined, "output")).schema,
  };
  const { $defs: _lifted, ...rest } = resolved;
  return rest;
}

describe("the success of every operation", () => {
  it("describes every 2xx answer by the schema of its body, and a 204 by none", async () => {
    const undescribed: string[] = [];
    for (const { method, path, operation } of await operations()) {
      for (const [status, response] of Object.entries(operation.responses ?? {})) {
        if (!status.startsWith("2")) continue;
        // A stream documents each event's data under its own media type.
        const schema = (response.content?.["application/json"] ?? response.content?.[EVENT_STREAM])
          ?.schema;
        if (status === "204" ? response.content !== undefined : schema === undefined) {
          undescribed.push(`${method} ${path}: ${status}`);
        }
      }
    }
    expect(undescribed).toEqual([]);
  });

  it("documents exactly the operations of API_ROUTES, each answering its entry's status and schema", async () => {
    const documented = new Map(
      (await operations()).map(({ method, path, operation }) => [
        `${method.toUpperCase()} ${path}`,
        operation,
      ]),
    );
    expect([...documented.keys()].sort()).toEqual(Object.keys(API_ROUTES).sort());
    for (const [key, answer] of Object.entries(API_ROUTES) as [ApiRoute, RouteAnswer][]) {
      const successes = Object.entries(documented.get(key)?.responses ?? {}).filter(([status]) =>
        status.startsWith("2"),
      );
      // One success, its entry's; a sealed read also answers what changed alone, as a 226.
      const sealed = (answer as { contract?: WriteContract }).contract?.sealed === true;
      expect({ key, statuses: successes.map(([status]) => status) }).toEqual({
        key,
        statuses: sealed ? [String(answer.status), "226"] : [String(answer.status)],
      });
      const media = "stream" in answer ? EVENT_STREAM : "application/json";
      expect({ key, schema: successes[0]?.[1].content?.[media]?.schema }).toEqual({
        key,
        schema: await documentedSchemaOf(answer),
      });
    }
  });
});

interface Operation {
  parameters?: { in: string; name: string; required?: boolean }[];
  responses?: Record<
    string,
    {
      description?: string;
      headers?: Record<string, unknown>;
      content?: Record<string, { schema?: unknown }>;
    }
  >;
  "x-write-contract"?: { idempotencyKey?: string; ifMatch?: boolean; shownOnce?: string[] };
}

type Documented = { method: string; path: string; operation: Operation };

function undocumentedHeaders(operation: Operation, raw: Response): string[] {
  const documented = Object.keys(operation.responses?.[String(raw.status)]?.headers ?? {});
  return CONTRACT_HEADERS.filter(
    (name) =>
      raw.headers.has(name) && !documented.some((d) => d.toLowerCase() === name.toLowerCase()),
  );
}

async function operations(of: AnyApp = app): Promise<Documented[]> {
  const { json } = await GET<{ paths: Record<string, Record<string, Operation>> }>(
    of,
    "/api/v1/openapi.json",
  );
  return Object.entries(json.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({ method, path, operation })),
  );
}

const takesHeader = (operation: Operation, name: string) =>
  (operation.parameters ?? []).some((p) => p.in === "header" && p.name === name);

/** Read from the descriptions `errorResponses()` writes. */
const documentedCodes = (operation: Operation) =>
  Object.values(operation.responses ?? {}).flatMap((r) => (r.description ?? "").split(", "));

/** Paths such as `secret` or `link.token` of `x-shown-once` fields, with `*` for an array element. */
export function shownOnceIn(schema: unknown, path: string[] = []): string[] {
  if (typeof schema !== "object" || schema === null) return [];
  const node = schema as Record<string, unknown>;
  const here = node["x-shown-once"] === true ? [path.join(".")] : [];
  const properties = Object.entries((node.properties as Record<string, unknown>) ?? {}).flatMap(
    ([name, child]) => shownOnceIn(child, [...path, name]),
  );
  const elements = node.items ? shownOnceIn(node.items, [...path, "*"]) : [];
  const variants = ["anyOf", "oneOf", "allOf"].flatMap((key) =>
    ((node[key] as unknown[]) ?? []).flatMap((child) => shownOnceIn(child, path)),
  );
  return [...here, ...properties, ...elements, ...variants];
}

function unnamedShownOnce(documented: Documented[]): string[] {
  const unnamed: string[] = [];
  for (const { method, path, operation } of documented) {
    if (!takesHeader(operation, IDEMPOTENCY_KEY_HEADER)) continue;
    const named = operation["x-write-contract"]?.shownOnce ?? [];
    for (const field of shownOnceOf(operation)) {
      if (!named.includes(field)) unnamed.push(`${method} ${path}: ${field}`);
    }
  }
  return unnamed;
}

function shownOnceOf(operation: Operation): string[] {
  return Object.entries(operation.responses ?? {})
    .filter(([status]) => Number(status) < 300)
    .flatMap(([, response]) =>
      Object.values(response.content ?? {}).flatMap(({ schema }) =>
        shownOnceIn(schema).flatMap((path) => (path.startsWith("data.") ? [path.slice(5)] : [])),
      ),
    );
}

/** The shared middleware documents its own refusals (`documented()`), so each is provoked on every operation. */
describe("what the shared middleware answers", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    simulateDbOutage(false);
  });
  afterEach(() => simulateDbOutage(false));

  const send = async (method: string, path: string, init: RequestInit = {}): Promise<Response> =>
    app.request(
      path.replace(/\{\w+\}/g, () => crypto.randomUUID()),
      { method: method.toUpperCase(), ...init },
    );

  const writes = (method: string) => !["get", "head"].includes(method);

  async function provoke(
    refusal: (method: string, path: string) => Promise<Response | null>,
  ): Promise<{ answered: Set<string>; undocumented: string[] }> {
    const answered = new Set<string>();
    const undocumented: string[] = [];
    for (const { method, path, operation } of await operations()) {
      const raw = await refusal(method, path);
      if (raw === null || raw.status < 400) continue;
      const { code } = (await raw.json()) as { code: string };
      answered.add(code);
      if (!documentedCodes(operation).includes(code)) {
        undocumented.push(`${method} ${path}: ${raw.status} ${code}`);
      }
      for (const name of undocumentedHeaders(operation, raw)) {
        undocumented.push(`${method} ${path}: ${raw.status} ${code} carries ${name}`);
      }
    }
    return { answered, undocumented };
  }

  const member = async (overrides: Parameters<typeof insertTestUser>[0] = {}) => {
    const { user } = await signInMember("owner", { person: overrides });
    return user;
  };

  const json = { "content-type": "application/json", "sec-fetch-site": "same-origin" };

  it("documents auth's refusal of no session", async () => {
    const result = await provoke((method, path) =>
      send(method, path, { headers: json, ...(writes(method) ? { body: "{}" } : {}) }),
    );
    expect(result.answered).toContain("UNAUTHORIZED");
    expect(result.undocumented).toEqual([]);
  });

  it("documents auth's refusal of a suspended account", async () => {
    await member({ banned: true });
    const result = await provoke((method, path) =>
      send(method, path, {
        headers: { ...withAuth().headers, ...json },
        ...(writes(method) ? { body: "{}" } : {}),
      }),
    );
    expect(result.answered).toContain("ACCOUNT_BANNED");
    expect(result.undocumented).toEqual([]);
  });

  it("documents the refusal of an organization the caller is no member of", async () => {
    await member();
    const result = await provoke((method, path) =>
      send(method, path, {
        headers: { ...withAuth().headers, ...json, [ORGANIZATION_HEADER]: crypto.randomUUID() },
        ...(writes(method) ? { body: "{}" } : {}),
      }),
    );
    expect(result.answered).toContain("NO_ACTIVE_ORGANIZATION");
    expect(result.undocumented).toEqual([]);
  });

  it("documents auth's answer while the session store is down", async () => {
    await member();
    simulateDbOutage(true);
    const result = await provoke((method, path) =>
      send(method, path, {
        headers: {
          ...withAuth({ headers: { cookie: `${env.sessionCookieName}=abc.def` } }).headers,
          ...json,
        },
        ...(writes(method) ? { body: "{}" } : {}),
      }),
    );
    expect(result.answered).toContain("SERVICE_UNAVAILABLE");
    expect(result.undocumented).toEqual([]);
  });

  it("documents the agent door's refusals: a token unknown, a link withdrawn", async () => {
    const { user, org } = await signInMember("owner");
    const unknown = await provoke((method, path) =>
      send(method, path, {
        headers: { ...json, authorization: `Bearer cb_${"a".repeat(43)}` },
        ...(writes(method) ? { body: "{}" } : {}),
      }),
    );
    expect(unknown.answered).toContain("UNAUTHORIZED");
    expect(unknown.undocumented).toEqual([]);
    const link = await insertTestAgentLink(user.id, org.id, { revokedAt: new Date() });
    const revoked = await provoke((method, path) =>
      send(method, path, {
        headers: { ...json, authorization: `Bearer ${link.secret}` },
        ...(writes(method) ? { body: "{}" } : {}),
      }),
    );
    expect(revoked.answered).toContain("AGENT_LINK_REVOKED");
    expect(revoked.undocumented).toEqual([]);
  });

  it("documents auth's write budget on every operation that writes", async () => {
    const user = await member();
    await db
      .insert(throttle)
      .values({ key: `write:${user.id}`, count: 999, windowStart: sql`now()` });
    const result = await provoke(async (method, path) =>
      writes(method)
        ? send(method, path, { headers: { ...withAuth().headers, ...json }, body: "{}" })
        : null,
    );
    expect(result.answered).toContain("RATE_LIMITED");
    expect(result.undocumented).toEqual([]);
  });

  it("documents the body limit on every operation that writes", async () => {
    const result = await provoke(async (method, path) =>
      writes(method)
        ? send(method, path, {
            headers: json,
            body: JSON.stringify({ blob: "x".repeat(env.BODY_LIMIT_BYTES + 1) }),
          })
        : null,
    );
    expect(result.answered).toContain("PAYLOAD_TOO_LARGE");
    expect(result.undocumented).toEqual([]);
  });

  it("documents the JSON guard on every operation that writes", async () => {
    const result = await provoke(async (method, path) =>
      writes(method)
        ? send(method, path, {
            headers: { "content-type": "application/xml", "sec-fetch-site": "same-origin" },
            body: "<note/>",
          })
        : null,
    );
    expect(result.answered).toContain("UNSUPPORTED_MEDIA_TYPE");
    expect(result.undocumented).toEqual([]);
  });

  it("documents the CSRF guard on every operation that writes", async () => {
    const result = await provoke(async (method, path) =>
      writes(method)
        ? send(method, path, {
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              origin: "https://elsewhere.test",
            },
          })
        : null,
    );
    expect(result.answered).toContain("FORBIDDEN");
    expect(result.undocumented).toEqual([]);
  });

  it("refuses a build under its platform's minimum on every operation but the configuration, and documents it", async () => {
    // `.env.test`'s minimum for iOS is 2.0.0.
    const old = { ...json, [APP_VERSION_HEADER]: "1.9.9", [APP_PLATFORM_HEADER]: "ios" };
    const passed: string[] = [];
    const result = await provoke(async (method, path) => {
      const raw = await send(method, path, {
        headers: old,
        ...(writes(method) ? { body: "{}" } : {}),
      });
      if (raw.status !== 426) passed.push(`${method} ${path}: ${raw.status}`);
      return raw;
    });
    expect(result.answered).toContain("CLIENT_TOO_OLD");
    expect(result.undocumented).toEqual([]);
    expect(passed).toEqual(["get /api/v1/config: 200"]);
  });

  it("documents, on every operation, what the error handler answers whatever the route", async () => {
    // The handler's own fault answers, held to HANDLER_ANSWERS by `tests/unit/common/error-handler.test.ts`.
    const undocumented = (await operations()).flatMap(({ method, path, operation }) =>
      HANDLER_ANSWERS.filter((code) => !documentedCodes(operation).includes(code)).map(
        (code) => `${method} ${path}: ${code}`,
      ),
    );
    expect(undocumented).toEqual([]);
  });
});

describe("the headers of an answer in the document", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  async function signedInWithDocument(options?: Parameters<typeof signInMember>[1]) {
    const { org } = await signInMember("owner", options);
    const byKey = new Map(
      (await operations()).map(({ method, path, operation }) => [
        `${method.toUpperCase()} ${path}`,
        operation,
      ]),
    );
    return { org, byKey };
  }

  const undocumentedIn = (byKey: Map<string, Operation>, answers: [string, Response][]) =>
    answers.flatMap(([key, raw]) =>
      undocumentedHeaders(byKey.get(key) ?? {}, raw).map((name) => `${key} ${raw.status}: ${name}`),
    );
  const atRevision = (revision: number) =>
    withAuth({ headers: { [IF_MATCH_HEADER]: `"${revision}"` } });

  it("documents every contract header a read, a change and a refused change carry, on its status", async () => {
    const { byKey } = await signedInWithDocument();
    const read = await GET(app, "/api/v1/organization", withAuth());
    const answers: [string, Response][] = [
      ["GET /api/v1/organization", read.raw],
      [
        "PATCH /api/v1/organization",
        (await PATCH(app, "/api/v1/organization", { name: "Renamed" }, atRevision(1))).raw,
      ],
      [
        "PATCH /api/v1/organization",
        (await PATCH(app, "/api/v1/organization", { name: "Again" }, atRevision(1))).raw,
      ],
    ];
    expect(answers.map(([, raw]) => raw.status)).toEqual([200, 200, 412]);
    expect(read.raw.headers.get("etag")).toBe('"1"');
    expect(undocumentedIn(byKey, answers)).toEqual([]);
  });

  it("documents every contract header a creation, its replay and a delete carry", async () => {
    // A platform admin, so the broadcasts' operations answer too.
    const { byKey } = await signedInWithDocument({ person: { role: PLATFORM_ADMIN_ROLE } });
    const keyed = withAuth({ headers: { [IDEMPOTENCY_KEY_HEADER]: '"one"' } });
    const created = await POST(app, "/api/v1/admin/broadcasts", draft(), keyed);
    const installation = crypto.randomUUID();
    const answers: [string, Response][] = [
      ["POST /api/v1/admin/broadcasts", created.raw],
      [
        "POST /api/v1/admin/broadcasts",
        (await POST(app, "/api/v1/admin/broadcasts", draft(), keyed)).raw,
      ],
      [
        "DELETE /api/v1/devices/{installationId}",
        (await DELETE(app, `/api/v1/devices/${installation}`, withAuth())).raw,
      ],
    ];
    expect(answers.map(([, raw]) => raw.status)).toEqual([201, 201, 204]);
    expect(created.raw.headers.get("etag")).toBe('"1"');
    expect(undocumentedIn(byKey, answers)).toEqual([]);
  });
});

describe("the write contract in the document", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  it("lists, on every operation with an Idempotency-Key or If-Match, the codes they answer", async () => {
    const missing: string[] = [];
    for (const { method, path, operation } of await operations()) {
      const expected = [
        ...(takesHeader(operation, IDEMPOTENCY_KEY_HEADER) ? IDEMPOTENT_CODES : []),
        ...(takesHeader(operation, IF_MATCH_HEADER) ? REVISION_CODES : []),
      ];
      for (const code of expected) {
        if (!documentedCodes(operation).includes(code)) missing.push(`${method} ${path}: ${code}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("finds the shown-once fields of a schema, nested and in arrays", () => {
    const schema = {
      type: "object",
      properties: {
        data: {
          type: "object",
          properties: {
            secret: { anyOf: [{ type: "string" }, { type: "null" }], "x-shown-once": true },
            links: {
              type: "array",
              items: { type: "object", properties: { token: { "x-shown-once": true } } },
            },
          },
        },
      },
    };
    expect(shownOnceIn(schema)).toEqual(["data.secret", "data.links.*.token"]);
  });

  it("names, in the contract of every operation with an Idempotency-Key, each field its answer shows once", async () => {
    expect(unnamedShownOnce(await operations())).toEqual([]);
  });

  /** Proves the guard above fires on a schema built as a route builds one, not only on the stored document. */
  it("refuses a real schema's shown-once field that the contract does not name", async () => {
    const keySchema = z.object({ id: z.string(), secret: shownOnce(z.string()) });
    const probe = (contract: Parameters<typeof defineRoute>[0]) => {
      const probeApp = new Hono<HonoEnv>();
      probeApp.post(
        "/api/v1/keys",
        describeRoute({ responses: successResponse({ status: 201, data: keySchema }) }),
        defineRoute(contract),
        (c) => c.json({ data: { id: "k", secret: "s" } }, 201),
      );
      probeApp.get("/api/v1/openapi.json", openApiHandler(probeApp));
      return probeApp;
    };
    expect(unnamedShownOnce(await operations(probe({ idempotencyKey: "optional" })))).toEqual([
      "post /api/v1/keys: secret",
    ]);
    expect(
      unnamedShownOnce(
        await operations(probe({ idempotencyKey: "optional", shownOnce: ["secret"] })),
      ),
    ).toEqual([]);
  });

  it("replays the recorded answer on every operation that takes an Idempotency-Key, and does nothing", async () => {
    // A platform admin, so the broadcasts' writes answer them too.
    const { user, org } = await signInMember("owner", { person: { role: PLATFORM_ADMIN_ROLE } });

    const keyed = (await operations()).filter(({ operation }) =>
      takesHeader(operation, IDEMPOTENCY_KEY_HEADER),
    );
    expect(keyed.map(({ method, path }) => `${method} ${path}`)).toContain(
      "post /api/v1/admin/broadcasts",
    );

    for (const { method, path } of keyed) {
      const param: Record<string, string> = {};
      const url = path.replace(/\{(\w+)\}/g, (_, name: string) => {
        param[name] = crypto.randomUUID();
        return param[name] as string;
      });
      const operation = `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ":$1")}`;
      const body = { probe: "a body no route accepts" };
      const recorded = { data: { recordedFor: operation } };
      const entry = (API_ROUTES as Readonly<Record<string, RouteEntry>>)[
        `${method.toUpperCase()} ${path}`
      ];
      await db.insert(idempotencyKey).values({
        // A key is scoped to the active organization only for organization operations.
        organizationId: entry?.tenancy === "organization" ? org.id : null,
        userId: user.id,
        operation,
        key: "repeat",
        fingerprint: fingerprintOf(operation, { param, query: {}, body }),
        status: 201,
        response: recorded,
        expiresAt: sql`now() + interval '1 hour'`,
      });
      const before = await db.select().from(auditLog);

      const raw = await replaying.request(url, {
        method: method.toUpperCase(),
        headers: {
          ...withAuth().headers,
          "content-type": "application/json",
          "sec-fetch-site": "same-origin",
          [IDEMPOTENCY_KEY_HEADER]: '"repeat"',
        },
        body: JSON.stringify(body),
      });

      expect({ operation, status: raw.status }).toEqual({ operation, status: 201 });
      expect(raw.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBe("true");
      expect(await raw.json()).toEqual(recorded);
      expect(await db.select().from(auditLog)).toEqual(before);
    }
  });
});

/** In tests, an undocumented `AppError` answers as a fault (`answeringDocumented()`). */
describe("a code an operation answers is one its document lists", () => {
  function planted(documented: Parameters<typeof errorResponses>) {
    const planted = new Hono<HonoEnv>();
    planted.onError(answeringDocumented(planted, errorHandler));
    planted.get(
      "/api/v1/planted/:id",
      describeRoute({ responses: { ...errorResponses(...documented) } }),
      () => {
        throw new AppError("User not found", "USER_NOT_FOUND");
      },
    );
    return planted;
  }

  it("answers a documented code as thrown", async () => {
    const { status, json } = await GET(planted(["USER_NOT_FOUND"]), "/api/v1/planted/1");
    expect(status).toBe(404);
    expect((json as { code: string }).code).toBe("USER_NOT_FOUND");
  });

  it("answers a code its document does not list as a fault naming both", async () => {
    const reported: string[] = [];
    const quiet = spyOn(console, "error").mockImplementation((line: unknown) => {
      reported.push(String(line));
    });
    try {
      const { status } = await GET(planted(["VALIDATION_ERROR"]), "/api/v1/planted/1");
      expect(status).toBe(500);
    } finally {
      quiet.mockRestore();
    }
    expect(reported.join("\n")).toContain(
      "GET /api/v1/planted/{id} answered USER_NOT_FOUND, which its document does not list",
    );
  });
});

/**
 * The built document is compared to `packages/types/api-document.json` and
 * oasdiff says what breaks. These plants prove the rules our oasdiff configuration adds.
 */
describe("the API does not break a client already deployed", () => {
  /** Read, not imported, since a type inferred from the whole document would slow every typecheck. */
  const committedDocument: unknown = JSON.parse(
    readFileSync(`${import.meta.dir}/../../../../${DOCUMENT_FILE}`, "utf8"),
  );
  const rules = (before: unknown, after: unknown, widenedEnums = true) =>
    documentBreaks(before, after, { widenedEnums }).map((line) => /\[([\w-]+)\]$/.exec(line)?.[1]);

  /** The recorded document of a route mounted as a module mounts one. */
  async function documented(query: z.ZodObject, body: z.ZodObject) {
    const probe = new Hono<HonoEnv>();
    probe.post(
      "/api/v1/things/:id",
      describeRoute({ summary: "A thing" }),
      validate("param", z.object({ id: z.uuid() })),
      validate("query", query),
      validate("json", body),
      (c) => c.body(null, 204),
    );
    probe.get("/api/v1/openapi.json", openApiHandler(probe));
    const { json } = await GET<Record<string, unknown>>(probe, "/api/v1/openapi.json");
    return recorded(json);
  }

  it("refuses a request narrowed, a field it no longer reads among them, and lets one widened pass", async () => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });
    const body = z.object({
      title: z.string().min(1).max(120),
      status: z.enum(["draft", "published"]).optional(),
      note: z.string().nullable().optional(),
    });
    const before = await documented(query, body);
    const narrowed = await documented(
      query.extend({ sort: z.enum(["newest", "oldest"]) }),
      body
        .extend({ status: z.enum(["draft"]), title: z.string().min(1).max(80) })
        .omit({ note: true }),
    );
    expect(rules(before, narrowed).sort()).toEqual([
      "new-required-request-parameter",
      "request-property-became-required",
      "request-property-enum-value-removed",
      "request-property-max-length-decreased",
      // oasdiff only warns of this one; our configuration makes it break.
      "request-property-removed",
    ]);
    const widened = await documented(
      query,
      body.extend({ summary: z.string().optional(), title: z.string().max(200) }),
    );
    expect(rules(before, widened)).toEqual([]);
  });

  interface Planted {
    properties: Record<string, Record<string, unknown>>;
    required: string[];
  }
  type Document = { components: { schemas: Record<string, Planted | undefined> } };

  /** Edits `NotificationDTO`, a core answer, so the plants survive removing the example module. */
  const withNotification = (
    change: (dto: Planted) => void,
    document: unknown = committedDocument,
  ) => {
    const copy = structuredClone(document) as Document;
    const dto = copy.components.schemas.NotificationDTO;
    if (!dto) throw new Error("NotificationDTO is gone: plant on another answer of the core");
    change(dto);
    return copy;
  };
  const optionalLink = (dto: Planted) => {
    dto.required = dto.required.filter((name) => name !== "link");
  };

  it("refuses an answer widened or a field of it gone, optional or not", () => {
    const nullable = withNotification((dto) => {
      dto.properties.title = { type: ["string", "null"] };
    });
    expect(new Set(rules(committedDocument, nullable))).toEqual(
      new Set(["response-property-became-nullable"]),
    );
    const optional = withNotification(optionalLink);
    expect(new Set(rules(committedDocument, optional))).toEqual(
      new Set(["response-property-became-optional"]),
    );
    const gone = withNotification((dto) => {
      delete dto.properties.link;
    }, optional);
    // oasdiff only reports this one; our configuration makes it break.
    expect(new Set(rules(optional, gone))).toEqual(new Set(["response-optional-property-removed"]));
  });

  it("refuses a closed enum's value added after the first release, and an open one's never", () => {
    const closed = (values: string[]) =>
      withNotification((dto) => {
        dto.properties.status = { type: "string", enum: values };
        dto.required = [...dto.required, "status"];
      });
    const before = closed(["unread", "read"]);
    const added = closed(["unread", "read", "archived"]);
    expect(new Set(rules(before, added))).toEqual(new Set(["response-property-enum-value-added"]));
    expect(rules(before, added, false)).toEqual([]);
    const open = (values: string[]) =>
      recorded(
        withNotification((dto) => {
          dto.properties.status = { type: "string", enum: values, "x-open-enum": true };
        }),
      );
    expect(rules(open(["unread"]), open(["unread", "read"]))).toEqual([]);
  });

  it("records the session cookie with no product's name, so a rename breaks no record", async () => {
    const { json } = await GET<Record<string, unknown>>(app, "/api/v1/openapi.json");
    const named = (name: string) =>
      recorded({
        ...json,
        components: {
          ...(json.components as object),
          securitySchemes: { sessionCookie: { type: "apiKey", in: "cookie", name } },
        },
      });
    expect(named("acme.session_token")).toEqual(named("codhash.session_token"));
  });

  it("answers and accepts every operation the committed document records, and it records every one", async () => {
    const { json } = await GET<Record<string, unknown>>(app, "/api/v1/openapi.json");
    const current = recorded(json);
    const broken = documentBreaks(committedDocument, current).map(
      (line) => `  ${line}: ship it as /api/v2 while v1 keeps answering`,
    );
    expect(broken.join("\n")).toBe("");
    // Additions are recorded, so the next change is held to them too.
    expect(current, `run bun run api:shapes to record what ${DOCUMENT_FILE} lacks`).toEqual(
      committedDocument as typeof current,
    );
  });
});
