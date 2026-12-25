import { describe, expect, it } from "bun:test";
import { createApiClient, NETWORK_ERROR, TIMEOUT } from "@app/data/transport";
import { ORGANIZATION_HEADER, problemDetails } from "@app/types";
import { answerFetch } from "./helpers/fetch";
import { ORGANIZATION_A } from "./helpers/fixtures";

/** `fetch` fails as for real: a `TypeError` when the connection fails, the signal's reason when aborted. */

function client(overrides: Partial<Parameters<typeof createApiClient>[0]> = {}) {
  const made = createApiClient({
    url: (path) => `https://api.test${path}`,
    timeoutMs: 1_000,
    ...overrides,
  });
  made.showOrganization(ORGANIZATION_A);
  return made;
}

/** Never answers, and rejects as a real `fetch` does when its signal aborts. */
function hang(_input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    const signal = init?.signal;
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

describe("createApiClient", () => {
  it("sends the query string, the JSON body and the headers", async () => {
    const sent: { url: string; init?: RequestInit }[] = [];
    answerFetch(async (input, init) => {
      sent.push({ url: String(input), init });
      return Response.json({ data: 1 });
    });
    const api = client({ headers: () => ({ "x-every": "1" }) });

    await api.get("/api/v1/invoices", { page: 2, tags: ["a", "b"], none: undefined });
    await api.post("/api/v1/invoices", { title: "t" }, { headers: { "x-call": "2" } });

    expect(sent[0]?.url).toBe("https://api.test/api/v1/invoices?page=2&tags=a&tags=b");
    expect(sent[1]?.init?.body).toBe(JSON.stringify({ title: "t" }));
    expect(sent[1]?.init?.headers).toEqual({
      "x-every": "1",
      [ORGANIZATION_HEADER]: ORGANIZATION_A,
      "x-call": "2",
      "Content-Type": "application/json",
    });
  });

  it("sends a body-less POST as JSON, which the API's CSRF guard reads as no form", async () => {
    const sent: (RequestInit | undefined)[] = [];
    answerFetch(async (_input, init) => {
      sent.push(init);
      return new Response(null, { status: 204 });
    });
    await client().post("/api/v1/invoices/1/accept");
    await client().delete("/api/v1/invoices/1");

    expect(sent[0]?.body).toBeUndefined();
    expect(sent[0]?.headers).toEqual({
      [ORGANIZATION_HEADER]: ORGANIZATION_A,
      "Content-Type": "application/json",
    });
    // No content type on a body-less write: it already needs a preflight cross-site.
    expect(sent[1]?.headers).toEqual({ [ORGANIZATION_HEADER]: ORGANIZATION_A });
  });

  it("sends the cookie a native client keeps, and none of the platform's own", async () => {
    const sent: (RequestInit | undefined)[] = [];
    answerFetch(async (_input, init) => {
      sent.push(init);
      return Response.json({ data: 1 });
    });
    let kept = "app.session_token=abc";
    const api = client({ init: { credentials: "include" }, cookie: () => kept });

    await api.get("/api/v1/me");
    kept = "";
    await api.get("/api/v1/me");

    expect(sent[0]).toMatchObject({
      credentials: "omit",
      headers: { Cookie: "app.session_token=abc" },
    });
    expect(sent[1]?.credentials).toBe("omit");
    expect(sent[1]?.headers).toEqual({});
  });

  it("answers a 204 with no data", async () => {
    answerFetch(async () => new Response(null, { status: 204 }));
    expect(await client().delete("/api/v1/invoices/1")).toEqual({ data: null, error: null });
  });

  it("returns the API's error with its code, status and issues, and reports it", async () => {
    const reported: unknown[] = [];
    answerFetch(async () =>
      Response.json(
        problemDetails({
          code: "VALIDATION_ERROR",
          detail: "Validation failed",
          issues: [{ in: "body", pointer: "/title", message: "Required" }],
        }),
        { status: 400 },
      ),
    );
    const result = await client({ onError: (error) => reported.push(error) }).post("/x", {});
    expect(result.error).toEqual({
      message: "Validation failed",
      code: "VALIDATION_ERROR",
      status: 400,
      issues: [{ in: "body", pointer: "/title", message: "Required" }],
    });
    expect(reported).toEqual([result.error]);
  });

  it("keeps what a refusal's headers say: when to retry, and the current revision", async () => {
    answerFetch(async () =>
      Response.json(problemDetails({ code: "REVISION_CHANGED", detail: "x" }), {
        status: 412,
        headers: { etag: '"4"', "retry-after": "5" },
      }),
    );
    const result = await client().patch("/x", {});
    expect(result.error).toMatchObject({ status: 412, etag: '"4"', retryAfterSeconds: 5 });
  });

  it("keeps the request id the API echoed on an error", async () => {
    answerFetch(async () =>
      Response.json(problemDetails({ code: "INTERNAL_ERROR", detail: "x" }), {
        status: 500,
        headers: { "x-request-id": "req-42" },
      }),
    );
    const result = await client().get("/x");
    expect(result.error).toMatchObject({ status: 500, requestId: "req-42" });
  });

  it("answers a failed connection with NETWORK_ERROR, and no status", async () => {
    answerFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    const result = await client().get("/x");
    expect(result.error).toEqual({ message: "Network error", code: NETWORK_ERROR });
  });

  it("gives up after its timeout with TIMEOUT", async () => {
    answerFetch(hang);
    const result = await client({ timeoutMs: 10 }).get("/x");
    expect(result.error?.code).toBe(TIMEOUT);
  });

  it("gives up with TIMEOUT on a body that stalls after its headers, rather than answer it empty", async () => {
    answerFetch(async (_input, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"data":'));
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), {
            once: true,
          });
        },
      });
      return new Response(body, { headers: { "content-type": "application/json" } });
    });
    const result = await client({ timeoutMs: 10 }).get("/x");
    expect(result).toEqual({ data: null, error: { message: "Request timed out", code: TIMEOUT } });
  });

  it("stops when the caller's signal aborts", async () => {
    answerFetch(hang);
    const caller = new AbortController();
    const pending = client().get("/x", undefined, { signal: caller.signal });
    caller.abort();
    expect((await pending).error?.code).toBe(TIMEOUT);
  });

  it("refuses a request without sending it", async () => {
    const api = client({
      refuse: (headers) =>
        headers.cookie ? null : { message: "No session", code: "UNAUTHORIZED" },
    });
    // No answer installed, so a request that went out would reject.
    expect(await api.get("/x")).toEqual({
      data: null,
      error: { message: "No session", code: "UNAUTHORIZED" },
    });
  });

  it("lets a fault in the code through instead of calling it a network error", async () => {
    // A non-network failure is a bug, and an error value would hide it.
    answerFetch(async () => {
      throw new Error("not a network failure");
    });
    await expect(client().get("/x")).rejects.toThrow("not a network failure");
  });
});

describe("a stream", () => {
  /** Sends `first`, then stalls, and fails as a fetched body does once its signal aborts. */
  const stalling = (first: string, signal?: AbortSignal | null) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(first));
        signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
      },
    });

  it("hands on its body once its headers said it succeeded, past the deadline", async () => {
    answerFetch(async () => new Response(stalling("data: {}\n\n"), { status: 200 }));
    const answered = await client({ timeoutMs: 50 }).stream("/api/v1/drafts", { title: "t" });
    if (!answered.data) throw new Error("the stream was refused");
    const read = await answered.data.getReader().read();
    expect(new TextDecoder().decode(read.value)).toBe("data: {}\n\n");
  });

  it("reads a refusal whole, with its code, and bounds one that stalls by the deadline", async () => {
    const reported: unknown[] = [];
    answerFetch(async () =>
      Response.json(problemDetails({ code: "RATE_LIMITED", detail: "Too many", requestId: "r1" }), {
        status: 429,
        headers: { "retry-after": "30" },
      }),
    );
    const refused = await client({ onError: (error) => reported.push(error) }).stream(
      "/api/v1/drafts",
      {},
    );
    expect(refused.error).toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
      retryAfterSeconds: 30,
    });
    expect(reported).toHaveLength(1);

    answerFetch(
      async (_input, init) => new Response(stalling('{"code":', init?.signal), { status: 429 }),
    );
    const stalled = await client({ timeoutMs: 50 }).stream("/api/v1/drafts", {});
    expect(stalled.error?.code).toBe(TIMEOUT);
  });
});
