import { Hono } from "hono";
import { reportError } from "../../common/observability";
import { env } from "../../config/env";
import { COMMON, type Served, serveScreensFile } from "./origin";
import { receiveInBatch } from "./service/batches";
import { receiveAsset } from "./service/uploads";

/** The listener of the screens' origin: what `serveScreensFile()` serves, and the files sent to it. */

const NOT_FOUND: Served = {
  status: 404,
  body: new TextEncoder().encode("Not found"),
  headers: { ...COMMON, "Content-Type": "text/plain; charset=utf-8" },
};

/**
 * Whether a request names the screens' origin by its host. A platform that routes one port a
 * service sends `SCREENS_ORIGIN`'s host to the API's own port: the server hands such a
 * request to the origin's app, never to the API's, so that host serves screens and nothing else.
 */
export function namesScreensOrigin(request: Request): boolean {
  return new URL(request.url).host === new URL(env.SCREENS_ORIGIN).host;
}

/** The listener's app: `GET` and `HEAD` alone and the question that precedes them, no cookie read or set, a fault answered 503. */
export function createScreensOrigin(): Hono {
  const app = new Hono();
  app.get(
    "/health/live",
    () => new Response('{"status":"ok"}', { headers: { "Content-Type": "application/json" } }),
  );
  app.on(["GET", "HEAD"], "*", async (c) => {
    const external = new URL(c.req.url);
    const origin = new URL(env.SCREENS_ORIGIN);
    const url = `${origin.origin}${external.pathname}${external.search}`;
    let served: Served | null;
    try {
      served = await serveScreensFile(url, c.req.header("range") ?? null);
    } catch {
      served = {
        status: 503,
        body: new TextEncoder().encode("Unavailable"),
        headers: { ...COMMON, "Cache-Control": "no-store", "Content-Type": "text/plain" },
      };
    }
    const answer = served ?? NOT_FOUND;
    const tag = answer.headers.ETag;
    if (tag && answer.status === 200 && c.req.header("if-none-match") === tag) {
      return new Response(null, { status: 304, headers: answer.headers });
    }
    return new Response(c.req.method === "HEAD" ? null : Buffer.from(answer.body), {
      status: answer.status,
      headers: answer.headers,
    });
  });
  // A read in CORS mode that carries a header of its own (a proxy's, a test harness's) is asked for
  // first: any page may read what a signed address serves, the headers it names with it, and no
  // credential ever, since `*` allows none.
  app.options("*", (c) => {
    const asked = c.req.header("access-control-request-headers");
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD",
        ...(asked ? { "Access-Control-Allow-Headers": asked } : {}),
        "Access-Control-Max-Age": "3600",
        Vary: "Access-Control-Request-Headers",
      },
    });
  });
  // An asset's raw bytes, to the address `GET /api/v1/projects/{id}/upload-address` signed: read as
  // a stream, never whole, and answered in JSON for the terminal that sent them.
  app.put("/u/:token", async (c) => {
    let received: Awaited<ReturnType<typeof receiveAsset>>;
    try {
      received = await receiveAsset(c.req.param("token"), {
        contentType: c.req.header("content-type") ?? null,
        contentLength: c.req.header("content-length") ?? null,
        body: c.req.raw.body,
      });
    } catch (error) {
      reportError("an asset sent was not received", error);
      received = { status: 503, body: { code: "SERVICE_UNAVAILABLE", detail: "Unavailable" } };
    }
    return new Response(JSON.stringify(received.body), {
      status: received.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  });
  // A file of a batch, to the address `GET /api/v1/boards/{id}/upload-batch` signed, its path after
  // it: answered by one line, which the agent that sent it reads. It names what the file loads, and
  // an address broken over two lines would add one of its own.
  app.put("/u/:token/:path{.+}", async (c) => {
    let received: Awaited<ReturnType<typeof receiveInBatch>>;
    try {
      received = await receiveInBatch(c.req.param("token"), c.req.param("path"), {
        place: c.req.query(),
        contentLength: c.req.header("content-length") ?? null,
        body: c.req.raw.body,
      });
    } catch (error) {
      reportError("a file of a batch was not received", error);
      received = { status: 503, line: "Unavailable: send it again" };
    }
    return new Response(`${received.line.replace(/[\n\r\v\f\u0085\u2028\u2029]+/g, " ")}\n`, {
      status: received.status,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  });
  app.all("*", () => new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } }));
  return app;
}
