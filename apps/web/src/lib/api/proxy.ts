import { BROWSER_TIMEOUT_MS } from "@app/data/transport";
import { type ErrorCode, PROBLEM_CONTENT_TYPE, problemDetails } from "@app/types";
import { fetchWithin, UnansweredError } from "@app/utils/outbound";
import { logRequest, reportError } from "@/lib/observability";
import {
  REQUEST_ID_HEADER,
  relayedHeaders,
  TRACEPARENT_HEADER,
  TRACESTATE_HEADER,
} from "@/lib/request-headers";

/**
 * Forwards `/api/*` to the API, so the browser only talks to the web origin.
 * The session cookie stays first-party on any host and the browser needs no CORS.
 * `redirect: "manual"` is essential: the browser, not the server, must follow the OAuth callback's 302.
 */

// RFC 7230 §6.1 hop-by-hop headers, plus the ones the proxy sets itself.
const REQUEST_DROP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
  // The API reads neither, and a link built from one would point at a host the client chose.
  "x-forwarded-host",
  "x-forwarded-proto",
  // Set by `relayedHeaders()`, never relayed as the client wrote them.
  REQUEST_ID_HEADER,
  TRACEPARENT_HEADER,
  TRACESTATE_HEADER,
]);

// fetch already decoded the body, so length and encoding no longer apply.
// `set-cookie` is appended back one cookie at a time below.
const RESPONSE_DROP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
  "set-cookie",
]);

export interface ProxyTarget {
  apiUrl: string;
  path: string[];
  search: string;
  /** The wait for the API's headers. Defaults to `BROWSER_TIMEOUT_MS`, since a browser is waiting. */
  timeoutMs?: number;
}

/** Refuses segments that would let a raw client walk out of `/api` upstream. */
export function isSafePath(path: string[]): boolean {
  return (
    path.length > 0 &&
    path.every((segment) => segment !== "" && segment !== "." && segment !== "..")
  );
}

export function buildTargetUrl({ apiUrl, path, search }: ProxyTarget): URL {
  const target = new URL(`/api/${path.map(encodeURIComponent).join("/")}`, apiUrl);
  target.search = search;
  return target;
}

export function buildUpstreamHeaders(request: Request): Headers {
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!REQUEST_DROP.has(key)) headers.set(key, value);
  });
  for (const [name, value] of Object.entries(relayedHeaders(request.headers))) {
    headers.set(name, value);
  }
  return headers;
}

export function buildDownstreamHeaders(upstream: Response): Headers {
  const headers = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!RESPONSE_DROP.has(key)) headers.set(key, value);
  });
  // Cookies must stay one header each: joining them breaks `Expires=` dates.
  for (const cookie of upstream.headers.getSetCookie()) headers.append("set-cookie", cookie);
  return headers;
}

function problemResponse(
  input: { code: ErrorCode; detail: string; requestId?: string },
  headers: Record<string, string> = {},
): Response {
  const body = problemDetails(input);
  return new Response(JSON.stringify(body), {
    status: body.status,
    headers: { ...headers, "content-type": PROBLEM_CONTENT_TYPE },
  });
}

/** Forwards one request and writes its access line. */
export async function proxyToApi(request: Request, target: ProxyTarget): Promise<Response> {
  const start = performance.now();
  const { response, requestId } = await forward(request, target);
  logRequest({
    ...(requestId ? { requestId } : {}),
    method: request.method,
    path: new URL(request.url).pathname,
    status: response.status,
    durationMs: Math.round(performance.now() - start),
  });
  return response;
}

async function forward(
  request: Request,
  target: ProxyTarget,
): Promise<{ response: Response; requestId?: string }> {
  if (!isSafePath(target.path)) {
    return {
      response: problemResponse({ code: "NOT_FOUND", detail: "Not found" }),
    };
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const headers = buildUpstreamHeaders(request);
  // The proxy's own answers and reports carry the same id the API logs.
  const requestId = headers.get(REQUEST_ID_HEADER) ?? undefined;
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers,
    redirect: "manual",
    cache: "no-store",
  };
  if (hasBody) {
    init.body = request.body;
    init.duplex = "half";
  }

  // The call stops when the browser leaves, or else an abandoned request holds a worker.
  // The deadline covers only the wait for headers, so a long streamed body is not cut.
  // An unreachable API answers Problem Details: Next's non-JSON 500 would carry no `code`.
  let upstream: Response;
  try {
    upstream = await fetchWithin(
      target.timeoutMs ?? BROWSER_TIMEOUT_MS,
      buildTargetUrl(target),
      { ...init, signal: request.signal },
      (response) => response,
    );
  } catch (error) {
    const reason = error instanceof UnansweredError ? error.reason : null;
    // The browser left: nothing failed and nobody reads the answer.
    if (reason === "aborted") return { response: new Response(null, { status: 499 }), requestId };
    reportError("the API proxy could not reach the API", error, { where: "proxy", requestId });
    const response = problemResponse(
      reason === "timeout"
        ? { code: "GATEWAY_TIMEOUT", detail: "The API did not answer in time", requestId }
        : { code: "BAD_GATEWAY", detail: "The API is unreachable", requestId },
      {
        "cache-control": "private, no-store",
        ...(requestId ? { [REQUEST_ID_HEADER]: requestId } : {}),
      },
    );
    return { response, requestId };
  }

  return {
    response: new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: buildDownstreamHeaders(upstream),
    }),
    requestId,
  };
}
