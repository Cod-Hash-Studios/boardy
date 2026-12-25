import { PROBLEM_CONTENT_TYPE, problemDetails } from "@app/types";
import { SECOND } from "@app/utils/time";
import { closeStreams, createApp } from "./app";
import { log } from "./common/logger";
import { installCrashReporting, reportError } from "./common/observability";
import { createShutdown, flushVendors, stopOnSignals } from "./common/shutdown";
import { env } from "./config/env";
import { closeDb, refuseSchemaPowers } from "./db/client";
import { startJobSender, stopJobSender } from "./db/jobs";
import { settleBackgroundTasks } from "./modules/auth";
import { settleRooms } from "./modules/live";
import { createScreensOrigin, LARGEST_BODY_BYTES, namesScreensOrigin } from "./modules/screens";

// Before the server exists, so a failure during boot is reported too.
installCrashReporting();

await refuseSchemaPowers();

// Started outside any transaction.
await startJobSender();

// Set once a stop begins: readiness answers 503 while the server drains.
let draining = false;
const app = createApp({ draining: () => draining });
// The screens' own origin: no cookie of the app's is sent to it, and what it serves runs sandboxed
// (`modules/screens/listener.ts`).
const screensOrigin = createScreensOrigin();

/** Both ports take the files sent to a signed address, each bounded as it arrives (`receiveInBatch`). */
const maxRequestBodySize = Math.max(env.BODY_LIMIT_BYTES * 4, LARGEST_BODY_BYTES + 1024 * 1024);

const server = Bun.serve({
  port: env.PORT,
  hostname: env.listenHostname,
  // The request Bun accepted, handed on as it is: `requestIP` works only on that one, so nothing
  // may rebuild it first. Hono puts the server on `c.env`, where the client-IP middleware reaches
  // the socket peer. A request that names the screens' origin by its host is the origin's alone:
  // where the platform routes one port a service, that host reaches this port.
  fetch: (request, held) =>
    namesScreensOrigin(request) ? screensOrigin.fetch(request) : app.fetch(request, held),
  // Requests idle for longer than this are closed. Bump for long exports.
  idleTimeout: 60,
  maxRequestBodySize,
  /**
   * The last resort for failures outside Hono's `onError`. Without it Bun
   * prints the error in full, a `DrizzleQueryError`'s bound `params` included.
   */
  error(error) {
    reportError("unhandled server error", error, { fatal: false });
    return new Response(
      JSON.stringify(problemDetails({ code: "INTERNAL_ERROR", detail: "Internal server error" })),
      { status: 500, headers: { "Content-Type": PROBLEM_CONTENT_TYPE } },
    );
  },
});

log.info("api started", { port: server.port, env: env.NODE_ENV });

// The same origin on a port of its own, for a platform that routes `SCREENS_ORIGIN` to a port, and
// for a developer's machine, where the two origins differ by their ports alone.
const screensServer = Bun.serve({
  port: env.SCREENS_PORT,
  hostname: env.listenHostname,
  fetch: screensOrigin.fetch,
  idleTimeout: 60,
  maxRequestBodySize,
  error(error) {
    reportError("unhandled screens origin error", error, { fatal: false });
    return new Response("Unavailable", { status: 503 });
  },
});
log.info("screens origin started", { port: screensServer.port });

/** How long the stop waits for Better Auth's emails, within the stop's own share. */
const AUTH_EMAILS_MS = 10 * SECOND;

/**
 * Graceful shutdown, so a deploy does not cut requests mid-flight. The stop
 * gets 30 s, the pool's `statement_timeout`: a request still open by then
 * would have had its query cancelled anyway.
 */
stopOnSignals(
  createShutdown({
    name: "api",
    drainMs: env.SHUTDOWN_DRAIN_MS,
    stopMs: 30 * SECOND,
    markUnready: () => {
      draining = true;
    },
    // Realtime streams never end soon, so end them first or the stop waits
    // on them. Then let the rooms say their tabs left, and Better Auth's
    // after-answer emails finish, before the database closes.
    stop: async () => {
      await closeStreams();
      await server.stop();
      await screensServer.stop();
      await settleRooms();
      await settleBackgroundTasks(AUTH_EMAILS_MS);
    },
    flush: flushVendors,
    flushMs: 5 * SECOND,
    close: async () => {
      await stopJobSender();
      await closeDb();
    },
  }),
);
