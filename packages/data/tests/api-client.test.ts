import { afterEach, describe, expect, it } from "bun:test";
import {
  entityTag,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  pathOf,
  realtimeEventSchema,
} from "@app/types";
import fc from "fast-check";
import {
  type ApiClient,
  ApiRequestError,
  call,
  callStream,
  type FetchResult,
  refusedPaths,
  serverSentEvents,
  setApiClient,
  writeOptions,
} from "../src/api-client";

function recording(answer: FetchResult<unknown>) {
  const sent: { method: string; path: string; payload?: unknown }[] = [];
  const client: ApiClient = {
    get: async <T>(path: string, params?: Record<string, unknown>) => {
      sent.push({ method: "GET", path, payload: params });
      return answer as FetchResult<T>;
    },
    post: async <T>(path: string, body?: unknown) => {
      sent.push({ method: "POST", path, payload: body });
      return answer as FetchResult<T>;
    },
    put: async <T>(path: string, body?: unknown) => {
      sent.push({ method: "PUT", path, payload: body });
      return answer as FetchResult<T>;
    },
    patch: async <T>(path: string, body?: unknown) => {
      sent.push({ method: "PATCH", path, payload: body });
      return answer as FetchResult<T>;
    },
    delete: async <T>(path: string) => {
      sent.push({ method: "DELETE", path });
      return answer as FetchResult<T>;
    },
    stream: async (path: string, body: unknown) => {
      sent.push({ method: "STREAM", path, payload: body });
      return answer as FetchResult<ReadableStream<Uint8Array>>;
    },
  };
  setApiClient(client);
  return sent;
}

afterEach(() => {
  recording({ data: null, error: { message: "no client in this test" } });
});

describe("refusedPaths", () => {
  const refusal = (issues: { in: "body" | "query" | "path"; pointer: string }[]) =>
    new ApiRequestError({
      message: "Invalid",
      status: 400,
      code: "VALIDATION_ERROR",
      issues: issues.map((issue) => ({ ...issue, message: "Invalid input" })),
    });

  it("names each body field a refusal points at, a nested one by its steps joined with dots, in order and once", () => {
    const error = refusal([
      { in: "body", pointer: "/copy/fr/title" },
      { in: "body", pointer: "/title" },
      { in: "body", pointer: "/title" },
      { in: "body", pointer: "/target/userId" },
    ]);
    expect(refusedPaths(error)).toEqual(["copy.fr.title", "title", "target.userId"]);
  });

  it("decodes a step's escapes, as the pointer writes them", () => {
    expect(refusedPaths(refusal([{ in: "body", pointer: "/a~1b/c~0d" }]))).toEqual(["a/b.c~d"]);
  });

  it("names nothing for the whole body, a part outside it, or another error", () => {
    expect(
      refusedPaths(
        refusal([
          { in: "body", pointer: "" },
          { in: "query", pointer: "/limit" },
          { in: "path", pointer: "/id" },
        ]),
      ),
    ).toEqual([]);
    expect(refusedPaths(new ApiRequestError({ message: "x", status: 500 }))).toEqual([]);
    expect(refusedPaths(new Error("x"))).toEqual([]);
  });
});

describe("writeOptions", () => {
  it("writes the revision as If-Match and the action's key, beside the caller's headers", () => {
    expect(
      writeOptions({ revision: 3, idempotencyKey: '"k"' }, { headers: { "x-a": "1" } }).headers,
    ).toEqual({ "x-a": "1", [IF_MATCH_HEADER]: entityTag(3), [IDEMPOTENCY_KEY_HEADER]: '"k"' });
  });

  it("writes neither header it is not given, and keeps the signal", () => {
    const signal = new AbortController().signal;
    expect(writeOptions({}, { signal })).toEqual({ headers: {}, signal });
  });

  it("carries the organization a write was made in, none named included", () => {
    expect(writeOptions({ organization: "o" }).organization).toBe("o");
    expect(writeOptions({ organization: null })).toEqual({ headers: {}, organization: null });
  });
});

describe("pathOf", () => {
  it("fills each parameter, encoded as one segment", () => {
    expect(pathOf("/api/v1/notes/{id}", { id: "a/b?c#d" })).toBe("/api/v1/notes/a%2Fb%3Fc%23d");
  });

  it("refuses a path whose parameter the call left out", () => {
    expect(() => pathOf("/api/v1/notes/{id}", {} as { id: string })).toThrow(
      "/api/v1/notes/{id} needs its id",
    );
  });

  /** Weighted towards what a router reads specially. */
  const segment = fc.oneof(
    fc.string(),
    fc.stringMatching(/^[./?#%&=\\ ]{0,6}$/),
    fc.constantFrom("..", ".", "%2F", "../admin", "?x=1", "#top", "a/b"),
  );

  it("never leaves the parameter's segment, whatever it holds", () => {
    fc.assert(
      fc.property(segment, (id) => {
        const path = pathOf("/api/v1/notes/{id}/replies", { id });
        expect(path.startsWith("/api/v1/notes/")).toBe(true);
        expect(path.endsWith("/replies")).toBe(true);
        const filled = path.slice("/api/v1/notes/".length, -"/replies".length);
        expect(/[/?#]/.test(filled)).toBe(false);
        expect(decodeURIComponent(filled)).toBe(id);
      }),
      { numRuns: 2000 },
    );
  });
});

describe("call", () => {
  it("sends an operation by its method, its encoded path and its payload", async () => {
    const sent = recording({
      data: { data: [], page: { nextCursor: null, limit: 20 } },
      error: null,
    });
    await call("GET /api/v1/audit", { query: { limit: 5 } }, { organization: "org-a" });
    await call("PATCH /api/v1/organization", { body: { name: "Acme" } }, { organization: null });
    expect(sent).toEqual([
      { method: "GET", path: "/api/v1/audit", payload: { limit: 5 } },
      { method: "PATCH", path: "/api/v1/organization", payload: { name: "Acme" } },
    ]);
  });

  it("sends a write's query in its path, which a write's client takes no other way", async () => {
    const sent = recording({ data: null, error: null });
    await call("POST /api/v1/public/notifications/unsubscribe", { query: { token: "a b.c" } });
    expect(sent).toEqual([
      {
        method: "POST",
        path: "/api/v1/public/notifications/unsubscribe?token=a+b.c",
        payload: undefined,
      },
    ]);
  });

  it("types a body and a query by the schemas the API validates them with", async () => {
    const sent = recording({ data: null, error: null });
    const org = { organization: null };
    // @ts-expect-error: a field the schema does not name.
    await call("PATCH /api/v1/organization", { body: { title: "Acme" } }, org);
    // @ts-expect-error: a field the schema requires, left out.
    await call("PATCH /api/v1/organization", { body: {} }, org);
    const device = { installationId: "x" };
    // @ts-expect-error: an operation that reads no body.
    await call("DELETE /api/v1/devices/{installationId}", { params: device, body: {} });
    // @ts-expect-error: a value the query's enum lacks.
    await call("GET /api/v1/audit", { query: { action: "nothing.done" } }, { organization: "a" });
    expect(sent).toHaveLength(4);
  });

  it("throws the API's error as an ApiRequestError", async () => {
    recording({ data: null, error: { message: "Gone", code: "USER_NOT_FOUND", status: 404 } });
    const failed = call("GET /api/v1/me", {});
    await expect(failed).rejects.toBeInstanceOf(ApiRequestError);
    await expect(failed).rejects.toMatchObject({ code: "USER_NOT_FOUND", status: 404 });
  });

  it("fills an operation's path parameters, encoded", async () => {
    const sent = recording({ data: null, error: null });
    await call(
      "PATCH /api/v1/admin/broadcasts/{id}",
      { params: { id: "x/y" }, body: { link: null } },
      { organization: null },
    );
    await call(
      "DELETE /api/v1/devices/{installationId}",
      { params: { installationId: "x" } },
      { organization: null },
    );
    expect(sent).toEqual([
      { method: "PATCH", path: "/api/v1/admin/broadcasts/x%2Fy", payload: { link: null } },
      { method: "DELETE", path: "/api/v1/devices/x" },
    ]);
  });
});

const body = (chunks: readonly string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });

async function eventsOf(stream: AsyncIterable<unknown>): Promise<unknown[] | string> {
  const events: unknown[] = [];
  try {
    for await (const event of stream) events.push(event);
    return events;
  } catch (error) {
    return (error as Error).name;
  }
}

describe("serverSentEvents", () => {
  const planted = {
    parse(data: unknown) {
      const event = data as { type?: unknown; text?: unknown };
      if (event.type === "done" || (event.type === "part" && typeof event.text === "string"))
        return event;
      throw Object.assign(new Error("not an event"), { name: "PlantedError" });
    },
  };

  it("yields each event as its schema parses it, whatever cuts the body, a comment none", async () => {
    const stream = body([
      'data: {"type":"part","te',
      'xt":"Dé"}\n\ndata: {"type":"part","text":"jà"}\n',
      '\n: a comment line\n\ndata: {"type":"done"}\n\n',
    ]);
    expect(await eventsOf(serverSentEvents(stream, planted))).toEqual([
      { type: "part", text: "Dé" },
      { type: "part", text: "jà" },
      { type: "done" },
    ]);
  });

  it("throws what its schema throws on an event it does not hold", async () => {
    const stream = body(['data: {"type":"part","text":3}\n\n']);
    expect(await eventsOf(serverSentEvents(stream, planted))).toBe("PlantedError");
  });
});

describe("callStream", () => {
  it("sends its operation, yields each event as the route's schema parses it, and throws a refusal before the stream", async () => {
    const sent = recording({
      data: body(['data: {"type":"ready"}\n\n']),
      error: null,
    });
    const read = () =>
      eventsOf(
        callStream("POST /api/v1/realtime", realtimeEventSchema, {}, { organization: "org-a" }),
      );
    expect(await read()).toEqual([{ type: "ready" }]);
    expect(sent).toEqual([{ method: "STREAM", path: "/api/v1/realtime", payload: undefined }]);
    recording({ data: null, error: { message: "no", code: "VALIDATION_ERROR", status: 400 } });
    expect(await read()).toBe("ApiRequestError");
  });
});
