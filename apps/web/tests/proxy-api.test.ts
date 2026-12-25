import { describe, expect, it, spyOn } from "bun:test";
import {
  APP_PLATFORM_HEADER,
  APP_VERSION_HEADER,
  IF_NONE_MATCH_HEADER,
  PROBLEM_CONTENT_TYPE,
} from "@app/types";
import fc from "fast-check";
import {
  buildDownstreamHeaders,
  buildTargetUrl,
  buildUpstreamHeaders,
  isSafePath,
  proxyToApi,
} from "@/lib/api/proxy";
import { answerFetch } from "./helpers/fetch";

const API_URL = "http://api.internal:3001";

describe("buildTargetUrl", () => {
  it("joins the path under /api on the API origin and keeps the query string", () => {
    const url = buildTargetUrl({ apiUrl: API_URL, path: ["auth", "get-session"], search: "?a=1" });
    expect(url.toString()).toBe("http://api.internal:3001/api/auth/get-session?a=1");
  });

  it("encodes special characters inside segments", () => {
    // No real route: naming a module's route would tie this test to it.
    const url = buildTargetUrl({ apiUrl: API_URL, path: ["records", "a b#c"], search: "" });
    expect(url.pathname).toBe("/api/records/a%20b%23c");
  });
});

describe("isSafePath", () => {
  it("rejects segments that could walk out of /api", () => {
    expect(isSafePath(["me"])).toBe(true);
    expect(isSafePath(["auth", "get-session"])).toBe(true);
    expect(isSafePath([])).toBe(false);
    expect(isSafePath(["..", "health"])).toBe(false);
    expect(isSafePath([".", "me"])).toBe(false);
    expect(isSafePath(["", "me"])).toBe(false);
  });
});

describe("isSafePath and buildTargetUrl, by property", () => {
  // Weighted towards what could walk a path: dots, slashes, their encodings, and path terminators.
  const segment = fc.oneof(
    fc.constantFrom("", ".", "..", "%2e%2e", "..%2f", "%2F", "\\"),
    fc.string({
      unit: fc.constantFrom(".", "/", "\\", "%", "2", "e", "f", "?", "#", ":", "@", " ", "a"),
      maxLength: 8,
    }),
  );

  it("keeps every accepted path under /api on the API origin, one segment per segment", () => {
    fc.assert(
      fc.property(fc.array(segment, { maxLength: 6 }), (path) => {
        if (!isSafePath(path)) return;
        const url = buildTargetUrl({ apiUrl: API_URL, path, search: "" });
        expect(url.origin).toBe(API_URL);
        expect(url.pathname.startsWith("/api/")).toBe(true);
        expect(url.pathname.split("/").length).toBe(path.length + 2);
      }),
      { numRuns: 5000 },
    );
  });
});

describe("buildUpstreamHeaders", () => {
  it("forwards cookies and origin, drops hop-by-hop headers and the client's forwarded host", () => {
    const request = new Request("https://app.example.com/api/me", {
      headers: {
        cookie: "better-auth.session_token=abc",
        origin: "https://app.example.com",
        host: "evil.example",
        "x-forwarded-host": "evil.example",
        "x-forwarded-proto": "http",
        connection: "keep-alive",
        "content-length": "12",
      },
    });
    const headers = buildUpstreamHeaders(request);
    expect(headers.get("cookie")).toBe("better-auth.session_token=abc");
    expect(headers.get("origin")).toBe("https://app.example.com");
    expect(headers.get("host")).toBeNull();
    expect(headers.get("connection")).toBeNull();
    expect(headers.get("content-length")).toBeNull();
    expect(headers.get("x-forwarded-host")).toBeNull();
    expect(headers.get("x-forwarded-proto")).toBeNull();
    expect([...headers.values()].some((value) => value.includes("evil.example"))).toBe(false);
  });
});

describe("the client address sent upstream", () => {
  // Only the API decides the client address (`apps/api/src/common/client-ip.ts`).
  it("relays x-forwarded-for as the edge left it, parsing nothing", () => {
    const request = new Request("https://app.example.com/api/me", {
      headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9, 162.158.1.1" },
    });
    expect(buildUpstreamHeaders(request).get("x-forwarded-for")).toBe(
      "6.6.6.6, 203.0.113.9, 162.158.1.1",
    );
  });
});

describe("the request id and trace context sent upstream", () => {
  const TRACEPARENT = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

  it("mints a request id for a browser call that carries none", () => {
    const headers = buildUpstreamHeaders(new Request("https://app.example.com/api/v1/me"));
    expect(headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("keeps an id the API would keep and replaces one it would refuse", () => {
    const kept = buildUpstreamHeaders(
      new Request("https://app.example.com/api/v1/me", { headers: { "x-request-id": "mine-1" } }),
    );
    expect(kept.get("x-request-id")).toBe("mine-1");
    const replaced = buildUpstreamHeaders(
      new Request("https://app.example.com/api/v1/me", { headers: { "x-request-id": "a b" } }),
    );
    expect(replaced.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  // The browser SDK sets these when tracing is on, and `@sentry/hono` continues the trace.
  it("relays sentry-trace and baggage as the browser's tracer wrote them", () => {
    const sentryTrace = "4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-1";
    const baggage = "sentry-trace_id=4bf92f3577b34da6a3ce929d0e0e4736,sentry-sampled=true";
    const headers = buildUpstreamHeaders(
      new Request("https://app.example.com/api/v1/me", {
        headers: { "sentry-trace": sentryTrace, baggage },
      }),
    );
    expect(headers.get("sentry-trace")).toBe(sentryTrace);
    expect(headers.get("baggage")).toBe(baggage);
  });

  it("relays a valid traceparent and drops a malformed one", () => {
    const traced = buildUpstreamHeaders(
      new Request("https://app.example.com/api/v1/me", {
        headers: { traceparent: TRACEPARENT, tracestate: "a=1" },
      }),
    );
    expect(traced.get("traceparent")).toBe(TRACEPARENT);
    expect(traced.get("tracestate")).toBe("a=1");
    const malformed = buildUpstreamHeaders(
      new Request("https://app.example.com/api/v1/me", {
        headers: { traceparent: "nope", tracestate: "a=1" },
      }),
    );
    expect(malformed.get("traceparent")).toBeNull();
    expect(malformed.get("tracestate")).toBeNull();
  });
});

describe("buildDownstreamHeaders", () => {
  it("keeps every Set-Cookie header separate and drops decoded-body headers", () => {
    const upstream = new Response("{}", {
      headers: [
        ["set-cookie", "a=1; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT"],
        ["set-cookie", "b=2; Path=/; HttpOnly"],
        ["content-type", "application/json"],
        ["content-encoding", "br"],
        ["content-length", "2"],
      ],
    });
    const headers = buildDownstreamHeaders(upstream);
    expect(headers.getSetCookie()).toEqual([
      "a=1; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT",
      "b=2; Path=/; HttpOnly",
    ]);
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("content-encoding")).toBeNull();
    expect(headers.get("content-length")).toBeNull();
  });
});

describe("proxyToApi", () => {
  it("refuses unsafe paths before contacting the API", async () => {
    let called = false;
    answerFetch(async () => {
      called = true;
      return new Response("{}");
    });
    const response = await proxyToApi(new Request("https://app.example.com/api/../health"), {
      apiUrl: API_URL,
      path: ["..", "health"],
      search: "",
    });
    expect(response.status).toBe(404);
    expect(called).toBe(false);
  });

  it("streams the request to the API and returns the API response, redirects untouched", async () => {
    const calls: Array<{ url: string; init: RequestInit & { duplex?: string } }> = [];
    answerFetch(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: input.toString(),
        init: (init ?? {}) as RequestInit & { duplex?: string },
      });
      return new Response(null, {
        status: 302,
        headers: { location: "https://app.example.com/fr/dashboard", "set-cookie": "s=1; Path=/" },
      });
    });

    const request = new Request("https://app.example.com/api/auth/callback/google?code=x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hello: "world" }),
    });
    const response = await proxyToApi(request, {
      apiUrl: API_URL,
      path: ["auth", "callback", "google"],
      search: "?code=x",
    });

    expect(calls).toHaveLength(1);
    const [call] = calls;
    if (!call) throw new Error("expected exactly one upstream call");
    const { url, init } = call;
    expect(url).toBe("http://api.internal:3001/api/auth/callback/google?code=x");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    expect(init.duplex).toBe("half");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://app.example.com/fr/dashboard");
    expect(response.headers.getSetCookie()).toEqual(["s=1; Path=/"]);
  });

  it("relays a native build's version and platform, and the API's 426 with its body, unchanged", async () => {
    const sent: Headers[] = [];
    const body = JSON.stringify({ status: 426, code: "CLIENT_TOO_OLD", title: "Upgrade Required" });
    answerFetch(async (_input: string | URL | Request, init?: RequestInit) => {
      sent.push(new Headers(init?.headers));
      return new Response(body, {
        status: 426,
        headers: { "content-type": PROBLEM_CONTENT_TYPE },
      });
    });
    const response = await proxyToApi(
      new Request("https://app.example.com/api/v1/me", {
        headers: { [APP_VERSION_HEADER]: "1.0.0", [APP_PLATFORM_HEADER]: "ios" },
      }),
      { apiUrl: API_URL, path: ["v1", "me"], search: "" },
    );
    expect(sent[0]?.get(APP_VERSION_HEADER)).toBe("1.0.0");
    expect(sent[0]?.get(APP_PLATFORM_HEADER)).toBe("ios");
    expect(response.status).toBe(426);
    expect(response.headers.get("content-type")).toBe(PROBLEM_CONTENT_TYPE);
    expect(await response.text()).toBe(body);
  });

  it("relays the seal a sealed read is asked with, and the API's 304 with its tag and no body", async () => {
    const sent: Headers[] = [];
    answerFetch(async (_input: string | URL | Request, init?: RequestInit) => {
      sent.push(new Headers(init?.headers));
      return new Response(null, {
        status: 304,
        headers: { etag: '"s1"', "cache-control": "private, no-store" },
      });
    });
    const response = await proxyToApi(
      new Request("https://app.example.com/api/v1/boards/b", {
        headers: { [IF_NONE_MATCH_HEADER]: '"s1"' },
      }),
      { apiUrl: API_URL, path: ["v1", "boards", "b"], search: "" },
    );
    expect(sent[0]?.get(IF_NONE_MATCH_HEADER)).toBe('"s1"');
    expect([response.status, response.headers.get("etag"), response.body]).toEqual([
      304,
      '"s1"',
      null,
    ]);
  });

  it("writes one access line per call: method, path without query, status, duration, request id", async () => {
    const info = spyOn(console, "log").mockImplementation(() => {});
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    answerFetch(
      async () => new Response("{}", { status: 200, headers: { "x-request-id": "req-7" } }),
    );
    await proxyToApi(
      new Request("https://app.example.com/api/v1/invoices?token=secret", {
        headers: { "x-request-id": "req-7" },
      }),
      { apiUrl: API_URL, path: ["v1", "invoices"], search: "?token=secret" },
    );
    expect(info).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    const record = info.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(record).toMatchObject({
      level: "info",
      msg: "request",
      requestId: "req-7",
      method: "GET",
      path: "/api/v1/invoices",
      status: 200,
    });
    expect(typeof record.durationMs).toBe("number");
    expect(JSON.stringify(record)).not.toContain("secret");
  });

  it("writes the access line of a call the API could not answer at warn", async () => {
    spyOn(console, "error").mockImplementation(() => {});
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    answerFetch(async () => {
      throw new TypeError("fetch failed");
    });
    const response = await proxyToApi(new Request("https://app.example.com/api/v1/invoices"), {
      apiUrl: API_URL,
      path: ["v1", "invoices"],
      search: "",
    });
    expect(warn.mock.calls[0]?.[1]).toMatchObject({
      level: "warn",
      status: 502,
      requestId: response.headers.get("x-request-id"),
    });
  });

  /** Never answers, and rejects as fetch does when its signal aborts. */
  function hangingUpstream() {
    const seen: { signal?: AbortSignal } = {};
    answerFetch((_input: string | URL | Request, init?: RequestInit) => {
      seen.signal = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
          once: true,
        });
      });
    });
    return seen;
  }

  const target = { apiUrl: API_URL, path: ["v1", "invoices"], search: "" };

  it("stops the upstream call when the browser goes away, and reports nothing", async () => {
    const reported = spyOn(console, "error").mockImplementation(() => {});
    const seen = hangingUpstream();
    const browser = new AbortController();
    const pending = proxyToApi(
      new Request("https://app.example.com/api/v1/invoices", { signal: browser.signal }),
      target,
    );

    browser.abort();

    expect((await pending).status).toBe(499);
    expect(seen.signal?.aborted).toBe(true);
    expect(reported).not.toHaveBeenCalled();
  });

  it("relays a cross-site preflight with no CORS of its own, as the API answers it", async () => {
    // The API answers a preflight with no Access-Control-* headers, which rules out cross-site JSON.
    answerFetch(
      async () => new Response(null, { status: 204, headers: { allow: "GET, OPTIONS" } }),
    );
    const response = await proxyToApi(
      new Request("https://app.example.com/api/v1/me", {
        method: "OPTIONS",
        headers: {
          origin: "https://evil.example",
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      }),
      { ...target, path: ["v1", "me"] },
    );
    expect(response.status).toBe(204);
    expect(
      [...response.headers.keys()].filter((name) => name.startsWith("access-control-")),
    ).toEqual([]);
  });

  it("answers 504 with a code when the API does not answer in time", async () => {
    spyOn(console, "error").mockImplementation(() => {});
    hangingUpstream();
    const response = await proxyToApi(new Request("https://app.example.com/api/v1/invoices"), {
      ...target,
      timeoutMs: 10,
    });
    expect(response.status).toBe(504);
    expect(await response.json()).toMatchObject({ status: 504, code: "GATEWAY_TIMEOUT" });
  });

  it("answers 502 with a code when the API cannot be reached, as a gateway does", async () => {
    const reported = spyOn(console, "error").mockImplementation(() => {});
    answerFetch(async () => {
      throw new TypeError("fetch failed");
    });
    const response = await proxyToApi(
      new Request("https://app.example.com/api/v1/invoices"),
      target,
    );
    expect(response.status).toBe(502);
    const requestId = response.headers.get("x-request-id");
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(reported.mock.calls[0]?.[1]).toMatchObject({ requestId });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(await response.json()).toEqual({
      type: "about:blank",
      title: "Bad Gateway",
      status: 502,
      detail: "The API is unreachable",
      instance: `urn:uuid:${requestId}`,
      requestId,
      code: "BAD_GATEWAY",
    });
    expect(reported).toHaveBeenCalledTimes(1);
  });

  it("does not cut a response body that streams for longer than the timeout", async () => {
    const seen: { signal?: AbortSignal } = {};
    answerFetch(async (_input: string | URL | Request, init?: RequestInit) => {
      seen.signal = init?.signal ?? undefined;
      // A slow download, not a slow API.
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          setTimeout(() => {
            controller.enqueue(new TextEncoder().encode("late"));
            controller.close();
          }, 50);
        },
      });
      return new Response(body, { status: 200 });
    });

    const response = await proxyToApi(new Request("https://app.example.com/api/v1/invoices"), {
      ...target,
      timeoutMs: 10,
    });

    expect(await response.text()).toBe("late");
    expect(seen.signal?.aborted).toBe(false);
  });
});
