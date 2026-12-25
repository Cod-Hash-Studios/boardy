import {
  A_IM_HEADER,
  type AnsweredCode,
  API_ROUTES,
  type ApiRoute,
  apiErrorSchema,
  DELTA_BASE_HEADER,
  EVENT_STREAM,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  IF_MATCH_HEADER,
  IF_NONE_MATCH_HEADER,
  IM_HEADER,
  PROBLEM_CONTENT_TYPE,
  type RouteAnswer,
  STATUS_OF,
  successSchemaOf,
  type WriteContract,
} from "@app/types";
import type { Context, ErrorHandler, Hono, MiddlewareHandler } from "hono";
import { generateSpecs, resolver, uniqueSymbol } from "hono-openapi";
import apiPackage from "../../package.json" with { type: "json" };
import { env } from "../config/env";
import type { HonoEnv } from "../types";
import { HANDLER_ANSWERS } from "./error-handler";
import { AppError } from "./errors";
import { routeKeyOf } from "./respond";

/**
 * Serves the OpenAPI 3.1 document generated from the routes, without Better
 * Auth's endpoints or the health probes.
 *
 * Middleware codes and write-contract headers are filed by
 * `completeDocument()` after every spec is merged, since two specs answering
 * one status would overwrite each other.
 */
export function openApiHandler(app: Hono<HonoEnv>) {
  let document: OpenApiDocument | null = null;
  return async (c: Context) => {
    document ??= completeDocument(
      (await generateSpecs(
        app,
        documentOptions(await problemSchemas()),
        c,
      )) as unknown as OpenApiDocument,
    );
    return c.json(document);
  };
}

/**
 * Wraps the error handler so an `AppError` code the operation's document does
 * not list answers a 500, failing the test that threw it. Tests only: it
 * builds the whole document on the first refusal.
 */
export function answeringDocumented(
  app: Hono<HonoEnv>,
  handler: ErrorHandler<HonoEnv>,
): ErrorHandler<HonoEnv> {
  let codes: Promise<Map<string, Set<string>>> | null = null;
  return async (err, c) => {
    if (err instanceof AppError) {
      codes ??= documentedCodes(app, c);
      const key = routeKeyOf(c);
      const listed = (await codes).get(key);
      if (listed && !listed.has(err.code))
        return handler(
          new Error(
            `${key} answered ${err.code}, which its document does not list: name it in the route's errors, or in the answers() of the middleware that refuses`,
            { cause: err },
          ),
          c,
        );
    }
    return handler(err, c);
  };
}

/** Every operation's error codes, by its key, as the completed document lists them. */
async function documentedCodes(app: Hono<HonoEnv>, c: Context): Promise<Map<string, Set<string>>> {
  const document = completeDocument(
    (await generateSpecs(
      app,
      documentOptions(await problemSchemas()),
      c,
    )) as unknown as OpenApiDocument,
  );
  const codes = new Map<string, Set<string>>();
  for (const [path, methods] of Object.entries(document.paths))
    for (const [method, operation] of Object.entries(methods))
      codes.set(
        `${method.toUpperCase()} ${path}`,
        new Set(
          Object.entries(operation.responses ?? {})
            .filter(([status]) => Number(status) >= 400)
            .flatMap(([, response]) => (response.description ?? "").split(", ")),
        ),
      );
  return codes;
}

/** The `ApiError` component and those it names, generated from `apiErrorSchema`. */
export async function problemSchemas(): Promise<Record<string, unknown>> {
  const { components } = await resolver(apiErrorSchema).toOpenAPISchema();
  return { ...components?.schemas };
}

function documentOptions(
  problemComponents: Record<string, unknown>,
): Parameters<typeof generateSpecs>[1] {
  return {
    // A route's `validate()` answers this, which no route need list.
    defaultValidationErrorResponse: errorResponses("VALIDATION_ERROR")[400],
    documentation: {
      info: {
        title: `${env.appName} API`,
        version: apiPackage.version,
        description: "Versioned API. Authentication endpoints live under /api/auth (Better Auth).",
      },
      servers: [{ url: env.BETTER_AUTH_URL, description: "Through the web proxy" }],
      components: {
        schemas: problemComponents,
        securitySchemes: {
          sessionCookie: {
            type: "apiKey",
            in: "cookie",
            name: env.sessionCookieName,
            description: `Session cookie issued by /api/auth/*, named \`__Secure-${env.sessionCookiePrefix}.session_token\` in production.`,
          },
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            description:
              "An agent link's token, `cb_` and 43 characters, shown once when the link is made. Only on the operations that list it; never beside the session cookie.",
          },
        },
      },
      security: [{ sessionCookie: [] }],
    },
    exclude: [/^\/api\/auth/, /^\/health/, "/api/v1/openapi.json"],
  } as Parameters<typeof generateSpecs>[1];
}

export const CONTRACT_HEADERS = [
  "ETag",
  "Location",
  "Retry-After",
  "RateLimit",
  "RateLimit-Policy",
  "WWW-Authenticate",
  IDEMPOTENT_REPLAYED_HEADER,
  "X-Request-Id",
] as const;

const SUCCESS_PHRASES = { 200: "OK", 201: "Created", 204: "No Content" } as const;

/** The success response for `describeRoute`. Takes an answer directly, as a test's probe route needs. */
export function successResponse(answer: RouteAnswer) {
  const schema = successSchemaOf(answer);
  return {
    [answer.status]: {
      description: SUCCESS_PHRASES[answer.status],
      // `created()` answers every 201 and always sets `Location`.
      ...(answer.status === 201
        ? { headers: { Location: header("The path of the resource created (RFC 9110).") } }
        : {}),
      ...(schema
        ? {
            content: {
              // A stream's events, each one's data a value of its schema, as JSON.
              ["stream" in answer ? EVENT_STREAM : "application/json"]: {
                schema: resolver(schema),
              },
            },
          }
        : {}),
    },
  };
}

/**
 * The success response from the operation's `API_ROUTES` entry, which
 * `respond()` answers too:
 * `responses: { ...success(key), ...errorResponses("INVOICE_NOT_FOUND") }`.
 */
export function success(key: ApiRoute) {
  return successResponse(API_ROUTES[key]);
}

interface HeaderObject {
  description: string;
  schema: { type: "string" | "integer" };
}

const header = (description: string, type: "string" | "integer" = "string"): HeaderObject => ({
  description,
  schema: { type },
});

const REQUEST_ID = header(
  "The id the request was logged under, the client's own when it sent one; an error's requestId.",
);

const RETRY_AFTER = header("Seconds until the same request may pass (RFC 9110).", "integer");

/** The headers each error code carries. */
const ERROR_HEADERS: Partial<Record<AnsweredCode, Record<string, HeaderObject>>> = {
  RATE_LIMITED: {
    "Retry-After": RETRY_AFTER,
    "RateLimit-Policy": header(
      'The policy, its quota and window (draft-ietf-httpapi-ratelimit-headers): "writes";q=120;w=60.',
    ),
    RateLimit: header('What remains of it, and when it resets: "writes";r=0;t=42.'),
  },
  REVISION_CHANGED: { ETag: header('The current revision, as `If-Match` sends it back: "4".') },
  UNAUTHORIZED: {
    "WWW-Authenticate": header(
      'How to authenticate: Session realm="api", the session cookie; Bearer realm="api" where the agent door refused a link\'s token.',
    ),
  },
  AGENT_LINK_REVOKED: {
    "WWW-Authenticate": header('Bearer realm="api": the link\'s token opens nothing any more.'),
  },
  SERVICE_UNAVAILABLE: { "Retry-After": RETRY_AFTER },
};

/**
 * The error responses for `describeRoute`, each code under its `STATUS_OF`
 * status so the document cannot disagree with the API. A middleware's codes
 * are documented by `documented()`, not here.
 */
export function errorResponses(...codes: AnsweredCode[]) {
  const byStatus = new Map<number, AnsweredCode[]>();
  for (const code of new Set(codes)) {
    const status = STATUS_OF[code];
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return Object.fromEntries(
    [...byStatus].map(([status, answered]) => {
      const headers = Object.assign({}, ...answered.map((code) => ERROR_HEADERS[code] ?? {}));
      return [
        status,
        {
          description: answered.join(", "),
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
          content: {
            [PROBLEM_CONTENT_TYPE]: { schema: { $ref: "#/components/schemas/ApiError" } },
          },
        },
      ];
    }),
  );
}

/** Where a middleware's answers are kept in a spec until `completeDocument()` files them. */
const ANSWERS = "x-answers";

/** A code a middleware answers, on every method or on writes only. */
interface Answer {
  code: AnsweredCode;
  writes?: true;
}

/** The codes a middleware answers, for `documented()`. `onWrites` apply to writing methods only. */
export function answers(codes: readonly AnsweredCode[], onWrites: readonly AnsweredCode[] = []) {
  return {
    [ANSWERS]: [
      ...codes.map((code): Answer => ({ code })),
      ...onWrites.map((code): Answer => ({ code, writes: true })),
    ],
  };
}

/**
 * A middleware carrying its part of the document, which joins every
 * operation it is mounted on. Its codes sit beside its code, so no operation
 * can leave one out.
 */
export function documented<H extends MiddlewareHandler>(
  middleware: H,
  spec: Record<string, unknown>,
): H {
  return Object.assign(middleware, { [uniqueSymbol]: { spec } });
}

/** The parts of the generated document `completeDocument()` reads. */
interface OpenApiResponse {
  description?: string;
  headers?: Record<string, HeaderObject>;
  content?: Record<string, { schema?: unknown }>;
}
interface OpenApiOperation {
  responses?: Record<string, OpenApiResponse>;
  [ANSWERS]?: Answer[];
  "x-write-contract"?: WriteContract;
  [key: string]: unknown;
}
interface OpenApiDocument {
  paths: Record<string, Record<string, OpenApiOperation>>;
  components?: { schemas?: Record<string, unknown> };
  [key: string]: unknown;
}

const READS = new Set(["get", "head", "options"]);

const HANDLED = answers(HANDLER_ANSWERS)[ANSWERS];

/**
 * Adds to each operation the codes its middlewares and the error handler
 * answer, its write contract's success headers, and `X-Request-Id` everywhere.
 */
export function completeDocument(document: OpenApiDocument): OpenApiDocument {
  for (const methods of Object.values(document.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      const responses = operation.responses ?? {};
      const listed = Object.entries(responses)
        .filter(([status]) => Number(status) >= 400)
        .flatMap(([, response]) => (response.description ?? "").split(", ") as AnsweredCode[]);
      const answered = [...(operation[ANSWERS] ?? []), ...HANDLED]
        .filter((answer) => !answer.writes || !READS.has(method))
        .map((answer) => answer.code);
      delete operation[ANSWERS];
      const successes = Object.fromEntries(
        Object.entries(responses)
          .filter(([status]) => Number(status) < 400)
          .map(([status, response]) => [
            status,
            withHeaders(
              response,
              contractHeaders(
                operation["x-write-contract"],
                status,
                carriesRevision(response, document),
              ),
            ),
          ]),
      );
      // A sealed read answers nothing where it still reads as the seal sent.
      if (operation["x-write-contract"]?.sealed) {
        successes["304"] = {
          description: "Not modified: the answer still reads as the seal `If-None-Match` names.",
        };
        // What changed alone, for a request that takes it (`A-IM: rows`): a `RowsDelta` of the
        // 200's body, laid over the answer `Delta-Base` names.
        successes["226"] = {
          description:
            "IM Used: what changed since the answer `If-None-Match` names, in the 200's own shape (a rows delta).",
          headers: {
            ETag: header("The seal of the answer once the delta is laid over the one held."),
            [IM_HEADER]: header("`rows`: the form of the delta."),
            [DELTA_BASE_HEADER]: header("The seal of the answer the delta is laid over."),
          },
          content: { "application/json": { schema: { type: "object" } } },
        };
      }
      // Every answer names the id the request was logged under.
      operation.responses = Object.fromEntries(
        Object.entries({ ...successes, ...errorResponses(...listed, ...answered) }).map(
          ([status, response]) => [status, withHeaders(response, { "X-Request-Id": REQUEST_ID })],
        ),
      );
    }
  }
  return document;
}

function withHeaders(response: OpenApiResponse, headers: Record<string, HeaderObject>) {
  return Object.keys(headers).length > 0
    ? { ...response, headers: { ...response.headers, ...headers } }
    : response;
}

/** Whether a success's body carries a revision in its data, which `defineRoute` answers as `ETag`. */
function carriesRevision(response: OpenApiResponse, document: OpenApiDocument): boolean {
  const resolve = (schema: unknown): Record<string, unknown> | undefined => {
    if (typeof schema !== "object" || schema === null) return undefined;
    const ref = (schema as { $ref?: string }).$ref;
    if (ref === undefined) return schema as Record<string, unknown>;
    return resolve(document.components?.schemas?.[ref.split("/").pop() ?? ""]);
  };
  const body = resolve(response.content?.["application/json"]?.schema);
  const data = resolve((body?.properties as Record<string, unknown> | undefined)?.data);
  return Boolean(data?.properties && "revision" in (data.properties as object));
}

/** The codes a route taking an `Idempotency-Key` answers, beyond a malformed key's 400. */
export const IDEMPOTENT_CODES = ["IDEMPOTENCY_KEY_REUSED", "IDEMPOTENCY_KEY_IN_FLIGHT"] as const;

/** The codes a route requiring `If-Match` answers. */
export const REVISION_CODES = ["REVISION_CHANGED", "REVISION_REQUIRED"] as const;

/** A success's contract headers: `ETag` when it holds a revision, `Idempotent-Replayed` when keyed. */
export function contractHeaders(
  contract: WriteContract | undefined,
  status: string,
  carriesRevision: boolean,
): Record<string, HeaderObject> {
  if (contract === undefined || !status.startsWith("2")) return {};
  return {
    ...(contract.sealed
      ? {
          ETag: header(
            "The seal of the answer's body, a strong entity tag: sent back in `If-None-Match`, an answer that still reads so is a 304.",
          ),
        }
      : carriesRevision && status !== "204"
        ? { ETag: header('The strong entity tag of the revision answered: "3".') }
        : {}),
    ...(contract.idempotencyKey
      ? {
          [IDEMPOTENT_REPLAYED_HEADER]: header(
            "`true` on a repeat of a request with the same key, which answers what the first did.",
          ),
        }
      : {}),
  };
}

/** The spec a write contract adds to its operation: header parameters, `x-write-contract` and its codes. */
export function writeContractSpec(contract: WriteContract) {
  const parameters = [
    ...(contract.idempotencyKey
      ? [
          {
            in: "header" as const,
            name: IDEMPOTENCY_KEY_HEADER,
            required: contract.idempotencyKey === "required",
            description:
              "A key for this request, sent again with its retries: a repeat answers what the first did, marked Idempotent-Replayed. 1 to 255 visible ASCII characters, quoted or bare.",
            schema: { type: "string" as const, minLength: 1, maxLength: 257 },
          },
        ]
      : []),
    ...(contract.ifMatch
      ? [
          {
            in: "header" as const,
            name: IF_MATCH_HEADER,
            required: true,
            description:
              'The revision as last read, its ETag ("3"): 428 without it, 412 when it changed since.',
            schema: { type: "string" as const },
          },
        ]
      : []),
    ...(contract.sealed
      ? [
          {
            in: "header" as const,
            name: IF_NONE_MATCH_HEADER,
            required: false,
            description:
              "The seal of the answer as last read, its ETag: while the answer still reads so, a 304 with no body.",
            schema: { type: "string" as const },
          },
          {
            in: "header" as const,
            name: A_IM_HEADER,
            required: false,
            description:
              "`rows`, with If-None-Match: where the answer changed and the one that seal named is still held, a 226 with what changed alone (RFC 3229), to lay over the answer held.",
            schema: { type: "string" as const },
          },
        ]
      : []),
  ];
  return {
    ...(parameters.length > 0 ? { parameters } : {}),
    "x-write-contract": contract,
    ...answers([
      ...(contract.idempotencyKey ? (["VALIDATION_ERROR", ...IDEMPOTENT_CODES] as const) : []),
      ...(contract.ifMatch ? REVISION_CODES : []),
    ]),
  };
}
