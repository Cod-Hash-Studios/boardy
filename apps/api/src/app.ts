import {
  apiMetrics,
  MONITOR_KEY_HEADER,
  MONITOR_TOKEN_HEADER,
  sameToken,
  watchEventLoop,
} from "@app/utils/metrics";
import { REQUEST_ID_MAX_LENGTH } from "@app/utils/request-id";
import { processRequests } from "@app/utils/request-tally";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import { resolveClientIpHeaders } from "./common/client-ip";
import { clientVersionGuard } from "./common/client-version";
import { errorHandler, notServed, unmatchedHandler } from "./common/error-handler";
import { AppError, issueAt } from "./common/errors";
import { requestLogContext } from "./common/log-context";
import { requestLogger } from "./common/logger";
import { answeringDocumented, answers, documented, openApiHandler } from "./common/openapi";
import { parsingAnswers } from "./common/respond";
import { env } from "./config/env";
import { pingDb } from "./db/client";
import { registerModuleHooks } from "./hooks";
import { trackRequests } from "./integrations/sentry";
import { OAUTH_PATHS } from "./mcp/oauth";
import { mcpRoutes } from "./mcp/routes";
import { accessRoutes } from "./modules/access/routes";
import { agentsRoutes } from "./modules/agents/routes";
import { aiRoutes } from "./modules/ai/routes";
import { archivesRoutes } from "./modules/archives/routes";
import { auditRoutes } from "./modules/audit/routes";
import { authRoutes, configRoutes } from "./modules/auth/routes";
import { boardsRoutes } from "./modules/boards/routes";
import { broadcastsRoutes } from "./modules/broadcasts/routes";
import { commentsRoutes } from "./modules/comments/routes";
import { designRoutes } from "./modules/design/routes";
import { hostedRoutes } from "./modules/hosted/routes";
import { libraryRoutes } from "./modules/library/routes";
import { liveRoutes } from "./modules/live/routes";
import { notificationRoutes } from "./modules/notifications/routes";
import { organizationRoutes } from "./modules/organizations/routes";
import { projectsRoutes } from "./modules/projects/routes";
import { proposalsRoutes } from "./modules/proposals/routes";
import { closeRealtime } from "./modules/realtime";
import { realtimeRoutes } from "./modules/realtime/routes";
import { isRawOperation } from "./modules/routing";
import { largeBodyOf } from "./modules/screens";
import { screensRoutes } from "./modules/screens/routes";
import { startRoutes } from "./modules/start/routes";
import { monitorStats, monitorWindowSchema } from "./modules/stats";
import { statsRoutes } from "./modules/stats/routes";
import { meRoutes } from "./modules/users/routes";
import { versionsRoutes } from "./modules/versions/routes";
import type { HonoEnv } from "./types";

/**
 * The routes mounted outside the contract, each with why. `app.test.ts` fails
 * on any other route not mounted through `moduleRoutes()`.
 */
export const OUTSIDE_THE_CONTRACT = {
  "GET /health/live": "the liveness probe, which answers without the database",
  "GET /health": "the readiness probe, the routing probe of an orchestrator",
  "GET /health/ready": "the readiness probe, by the name some orchestrators expect",
  "GET /api/auth/*": "Better Auth's endpoints, mounted as-is, on its own contract",
  "POST /api/auth/*": "Better Auth's endpoints, mounted as-is, on its own contract",
  "GET /api/v1/openapi.json": "the document of the contract itself",
  "POST /api/mcp":
    "the connector, on the Model Context Protocol's own contract: each tool calls the contract's routes as its link",
  "GET /api/mcp": "the connector's transport, which keeps no stream open: answered 405",
  "DELETE /api/mcp": "the connector's transport, which keeps no session to end: answered 405",
  "GET /.well-known/oauth-protected-resource":
    "where a connector's client learns who signs it in (RFC 9728), at the root a client may probe",
  "GET /.well-known/oauth-protected-resource/api/mcp":
    "the same document at the address RFC 9728 derives from the connector's own",
  "GET /.well-known/oauth-authorization-server":
    "how a connector's client signs in: its endpoints and PKCE (RFC 8414)",
  "POST /api/oauth/register":
    "a connector's client registers itself (RFC 7591), on OAuth's own contract; nothing is stored",
  "POST /api/oauth/token":
    "a connector's client exchanges its code for its link's token (RFC 6749), on OAuth's own contract",
  "GET /internal/metrics":
    "what the monitor reads beside /health, behind MONITOR_TOKEN, mounted only when it is set",
  "GET /internal/stats":
    "the monitor' Stats contract, behind MONITOR_STATS_KEY, mounted only when it is set",
} as const;

interface CreateAppOptions {
  /** Request logging. Off in tests. */
  logger?: boolean;
  /** Whether the process is stopping, so readiness answers 503. */
  draining?: () => boolean;
  /**
   * Answer an undocumented `AppError` code as a 500, for tests. An option
   * rather than `NODE_ENV`, which the root `.env` sets to `development`.
   */
  refuseUndocumentedCodes?: boolean;
  /** Answer a success its schema refuses as a 500, for tests. */
  parseAnswers?: boolean;
  /** The origins a browser writes from. Defaults to the environment's. */
  appOrigins?: string[];
  /** Defaults to `MONITOR_TOKEN`. With none, `/internal/metrics` is not mounted. */
  monitorToken?: string | null;
  /** Defaults to `MONITOR_STATS_KEY`. With none, `/internal/stats` is not mounted. */
  statsKey?: string | null;
}

/**
 * Apple posts its sign-in answer as a form from its own origin (decision 0021). Better Auth only
 * turns it into a GET of the same path, where the state is checked, so the JSON and CSRF guards
 * let it through as they do a vendor's callback.
 */
const APPLE_FORM_POST = "/api/auth/callback/apple";

/**
 * A connector's client exchanges its code as OAuth says, a form posted from its own servers with no
 * session and no cookie (RFC 6749 §4.1.3): let through as a vendor's callback is, the code and its
 * PKCE verifier being what it is judged on.
 */
function passesBodyGuards(method: string, path: string): boolean {
  return (
    isRawOperation(method, path) ||
    (method === "POST" && (path === APPLE_FORM_POST || path === OAUTH_PATHS.token))
  );
}

/** The one place middlewares and routes are mounted, for the server and the tests alike. */
export function createApp(options: CreateAppOptions = {}) {
  // Before any route can call a module: the worker fills the same hooks.
  registerModuleHooks();
  const app = new Hono<HonoEnv>();

  // ── Global middleware ──────────────────────────────────────────────────
  // The client address, resolved first: `requestIP` returns `null` for a
  // rebuilt request. Here rather than in `index.ts` so the tests run it.
  app.use("*", async (c, next) => {
    const runtime = c.env as { requestIP?: (r: Request) => { address: string } | null } | undefined;
    const headers = resolveClientIpHeaders(
      c.req.raw.headers,
      runtime?.requestIP?.(c.req.raw)?.address,
    );
    c.req.raw = new Request(c.req.raw, { headers });
    await next();
  });

  // An incoming id is kept when it matches the log contract's pattern
  // (`@app/utils/request-id`). A test keeps the two in step.
  app.use("*", requestId({ limitLength: REQUEST_ID_MAX_LENGTH }));
  // Before the access logger, so every line names the request, person and organization.
  app.use("*", requestLogContext());
  if (options.logger ?? true) app.use("*", requestLogger());
  // Sentry's per-request scope. Faults are still reported by the error handler alone.
  const tracked = trackRequests(app);
  if (tracked) app.use("*", tracked);
  // HSTS and frame options are the web app's job: the browser sees the web
  // origin, and relaying HSTS from a staging API would poison the whole domain.
  app.use("*", secureHeaders({ strictTransportSecurity: false, xFrameOptions: false }));
  // No CORS: a browser reaches the API only through the web app's proxy (decision 0014).
  // Each guard under /api documents the code it answers (`documented()`).

  // In the tests, a success its schema refuses is a fault.
  if (options.parseAnswers) app.use("/api/v1/*", parsingAnswers);
  // Nothing served here is cacheable by a browser or an intermediary.
  app.use("/api/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "private, no-store");
  });
  // A native build under its minimum is refused before anything else is judged.
  app.use("/api/*", documented(clientVersionGuard, answers(["CLIENT_TOO_OLD"])));
  // Before the JSON guard, which reads the whole body. Otherwise the only
  // ceiling would be `Bun.serve`'s, four times `BODY_LIMIT_BYTES`.
  // A screen's HTML and a file in base64 pass the default: their routes name their own ceiling.
  const defaultLimit: MiddlewareHandler = bodyLimit({ maxSize: env.BODY_LIMIT_BYTES });
  const JSON_TYPE = /^application\/([a-z.+-]+\+)?json\b/i;
  // A file's route past its ceiling answers its own refusal, the file too large, its bound named.
  const limitOf = (large: ReturnType<typeof largeBodyOf>): MiddlewareHandler => {
    if (!large) return defaultLimit;
    const { bytes, refusal } = large;
    if (!refusal) return bodyLimit({ maxSize: bytes });
    return bodyLimit({
      maxSize: bytes,
      onError: () => {
        throw refusal();
      },
    });
  };
  app.use(
    "/api/*",
    documented(
      // A body of another type than JSON with no length, sent chunked, is read no further than the
      // default ceiling: the JSON guard refuses one of a length past it unread, before anyone is
      // authenticated, but this one's length is known only once read.
      (c, next) => {
        const large =
          c.req.header("content-length") !== undefined ||
          JSON_TYPE.test(c.req.header("content-type") ?? "")
            ? largeBodyOf(c.req.method, c.req.path)
            : null;
        return limitOf(large)(c, next);
      },
      answers([], ["PAYLOAD_TOO_LARGE", "FILE_TOO_LARGE"]),
    ),
  );

  /**
   * Refuses a non-empty body that is not JSON. Hono's validator would hand
   * the schema `{}`, so a mutation would run on defaults. A middleware, since
   * wrapping the validator loses `c.req.valid()`'s inference.
   *
   * It runs before CSRF and refuses every body a cross-site page can send
   * without a preflight, leaving CSRF the body-less POST. A `raw` operation,
   * a signed vendor callback, is let through.
   */
  const jsonGuard: MiddlewareHandler = async (c, next) => {
    const method = c.req.method;
    if (method !== "GET" && method !== "HEAD" && !passesBodyGuards(method, c.req.path)) {
      const contentType = c.req.header("content-type") ?? "";
      if (!JSON_TYPE.test(contentType)) {
        // A body no route reads is refused unread past the default ceiling: a route that raises its
        // own ceiling takes JSON alone, so a large body of another type is never held in memory.
        const length = Number(c.req.header("content-length") ?? "0");
        if (length > env.BODY_LIMIT_BYTES)
          throw new AppError("Expected Content-Type: application/json", "UNSUPPORTED_MEDIA_TYPE");
        const body = await c.req.raw.clone().text();
        if (body.trim() !== "") {
          throw new AppError("Expected Content-Type: application/json", "UNSUPPORTED_MEDIA_TYPE");
        }
      }
    }
    await next();
  };
  app.use("/api/*", documented(jsonGuard, answers([], ["UNSUPPORTED_MEDIA_TYPE"])));

  // CSRF as defence in depth. Hono's `csrf` reads a missing Content-Type as a
  // form and would refuse native clients' body-less DELETEs. DELETE, PUT and
  // PATCH without one are exempt: a browser cannot send them cross-site
  // without a preflight.
  const csrfGuard = csrf({ origin: options.appOrigins ?? env.appOrigins });
  const PREFLIGHTED = new Set(["DELETE", "PUT", "PATCH"]);
  app.use(
    "/api/*",
    documented(
      (c, next) =>
        (PREFLIGHTED.has(c.req.method) && !c.req.header("content-type")) ||
        passesBodyGuards(c.req.method, c.req.path)
          ? next()
          : csrfGuard(c, next),
      answers([], ["FORBIDDEN"]),
    ),
  );

  // In the tests, an AppError its operation's document does not list is a 500.
  app.onError(
    options.refuseUndocumentedCodes ? answeringDocumented(app, errorHandler) : errorHandler,
  );
  app.notFound(unmatchedHandler(app));

  // ── Health ─────────────────────────────────────────────────────────────
  // Restart on /health/live and route on /health, so a database incident
  // does not restart every replica.
  app.get("/health/live", (c) => c.json({ status: "ok", timestamp: new Date().toISOString() }));
  const draining = options.draining ?? (() => false);
  const ready = async (c: Context<HonoEnv>) => {
    if (draining()) {
      return c.json({ status: "stopping", timestamp: new Date().toISOString() }, 503);
    }
    const dbOk = await pingDb();
    return c.json(
      {
        status: dbOk ? "ok" : "degraded",
        db: dbOk ? "up" : "down",
        timestamp: new Date().toISOString(),
      },
      dbOk ? 200 : 503,
    );
  };
  app.get("/health", ready);
  app.get("/health/ready", ready);

  // ── Metrics (the monitor' contract) ────────────────────────────────────────
  // Without the token, any method gets a 404, so a probe cannot tell the
  // route exists. The `all` route stops other methods getting a 405.
  const monitorToken =
    options.monitorToken === undefined ? env.MONITOR_TOKEN : (options.monitorToken ?? undefined);
  if (monitorToken) {
    watchEventLoop();
    app.get("/internal/metrics", async (c) => {
      if (c.req.method !== "GET" || !sameToken(c.req.header(MONITOR_TOKEN_HEADER), monitorToken))
        return notServed(c);
      const connected = await pingDb();
      c.header("Cache-Control", "no-store");
      return c.json(
        apiMetrics({
          connected,
          release: env.RELEASE,
          // Counted by the access line, so only while request logging is on.
          requests: processRequests.read(),
        }),
      );
    });
    app.all("/internal/metrics", notServed);
  }

  // ── Usage figures ──
  // Guarded like the metrics, with its own key.
  const statsKey =
    options.statsKey === undefined ? env.MONITOR_STATS_KEY : (options.statsKey ?? undefined);
  if (statsKey) {
    app.get("/internal/stats", async (c) => {
      if (c.req.method !== "GET" || !sameToken(c.req.header(MONITOR_KEY_HEADER), statsKey))
        return notServed(c);
      const window = monitorWindowSchema.safeParse({ window_hours: c.req.query("window_hours") });
      if (!window.success)
        throw new AppError("Validation failed", "VALIDATION_ERROR", {
          issues: window.error.issues.map((issue) => issueAt("query", issue.path, issue.message)),
        });
      c.header("Cache-Control", "no-store");
      return c.json(await monitorStats(window.data));
    });
    app.all("/internal/stats", notServed);
  }

  // ── Auth (Better Auth passthrough) ─────────────────────────────────────
  app.route("/api/auth", authRoutes);

  // ── Module routes (versioned: mobile clients cannot be updated in lockstep) ─
  // Each module's router holds its operations at their full paths.
  app.route("/", configRoutes);
  app.route("/", meRoutes);
  app.route("/", organizationRoutes);
  app.route("/", auditRoutes);
  app.route("/", aiRoutes);
  app.route("/", statsRoutes);
  app.route("/", broadcastsRoutes);
  app.route("/", notificationRoutes);
  app.route("/", realtimeRoutes);
  app.route("/", accessRoutes);
  app.route("/", archivesRoutes);
  app.route("/", projectsRoutes);
  app.route("/", boardsRoutes);
  app.route("/", screensRoutes);
  app.route("/", liveRoutes);
  app.route("/", agentsRoutes);
  app.route("/", commentsRoutes);
  app.route("/", versionsRoutes);
  app.route("/", proposalsRoutes);
  app.route("/", startRoutes);
  app.route("/", libraryRoutes);
  app.route("/", hostedRoutes);
  app.route("/", designRoutes);
  // Each module's routes, one line per module: app.route("/", <module>Routes);

  // ── The connector (MCP): an agent link's tools, each one calling the routes above ──────────
  app.route(
    "/",
    mcpRoutes((request, c) => app.fetch(request, c.env)),
  );

  // ── Contract ───────────────────────────────────────────────────────────
  // OpenAPI 3.1, generated from the routes above.
  app.get("/api/v1/openapi.json", openApiHandler(app));

  return app;
}

/**
 * Ends the realtime streams and refuses new ones. The server's stop waits on
 * every open request and would otherwise wait past its bound.
 */
export async function closeStreams(): Promise<void> {
  await closeRealtime();
}
