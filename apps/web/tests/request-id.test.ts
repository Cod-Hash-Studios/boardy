import { describe, expect, it } from "bun:test";
import fc from "fast-check";
import { relayedHeaders, resolveRequestId } from "../src/lib/request-headers";

// The API's `hono/request-id` replaces an id it refuses.
// The web must refuse the same ones, or one request gets two ids.
describe("resolveRequestId", () => {
  it("keeps an id the API would keep", () => {
    expect(resolveRequestId("abc-123_X=")).toBe("abc-123_X=");
    expect(resolveRequestId("a".repeat(255))).toBe("a".repeat(255));
  });

  it("replaces an id the API would replace", () => {
    for (const refused of ["has space", "semi;colon", "a".repeat(256), "", null]) {
      const resolved = resolveRequestId(refused);
      expect(resolved).not.toBe(refused);
      expect(resolved).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});

const TRACEPARENT = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

describe("relayedHeaders", () => {
  it("mints a request id when the request carries none, and keeps a valid one", () => {
    expect(relayedHeaders(new Headers())["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(relayedHeaders(new Headers({ "x-request-id": "req-1" }))).toEqual({
      "x-request-id": "req-1",
    });
  });

  // A public read counts under the visitor, never this server.
  it("relays the client's address chain as the edge left it, parsing nothing", () => {
    expect(
      relayedHeaders(
        new Headers({ "x-request-id": "r", "x-forwarded-for": "6.6.6.6, 203.0.113.9" }),
      ),
    ).toEqual({ "x-request-id": "r", "x-forwarded-for": "6.6.6.6, 203.0.113.9" });
  });

  it("replaces an id the API would refuse", () => {
    const id = relayedHeaders(new Headers({ "x-request-id": "not valid;" }))["x-request-id"];
    expect(id).not.toBe("not valid;");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("passes on a well-formed trace context", () => {
    expect(
      relayedHeaders(
        new Headers({ "x-request-id": "r", traceparent: TRACEPARENT, tracestate: "vendor=a1,b=2" }),
      ),
    ).toEqual({ "x-request-id": "r", traceparent: TRACEPARENT, tracestate: "vendor=a1,b=2" });
  });

  it("drops a malformed traceparent, and the tracestate that came with it", () => {
    for (const traceparent of [
      "ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01", // version ff
      "00-00000000000000000000000000000000-00f067aa0ba902b7-01", // zero trace id
      "00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01", // zero parent id
      "00-4bf92f3577b34da6a3ce929d0e0e473-00f067aa0ba902b7-01", // short trace id
      `${TRACEPARENT}-extra`,
      "garbage",
    ]) {
      expect(
        relayedHeaders(new Headers({ "x-request-id": "r", traceparent, tracestate: "a=1" })),
      ).toEqual({ "x-request-id": "r" });
    }
  });

  it("drops a tracestate beyond the recommendation's bounds", () => {
    const tooMany = Array.from({ length: 33 }, (_, i) => `k${i}=v`).join(",");
    expect(
      relayedHeaders(
        new Headers({ "x-request-id": "r", traceparent: TRACEPARENT, tracestate: tooMany }),
      ),
    ).toEqual({ "x-request-id": "r", traceparent: TRACEPARENT });
  });

  it("sends only what the API and a tracer can parse, for any input", () => {
    const hex = (length: number) =>
      fc.string({
        unit: fc.constantFrom(..."0123456789abcdefF"),
        minLength: length,
        maxLength: length,
      });
    const traceparent = fc.oneof(
      fc.string(),
      fc.tuple(hex(2), hex(32), hex(16), hex(2)).map((parts) => parts.join("-")),
    );
    fc.assert(
      fc.property(fc.option(fc.string()), fc.option(traceparent), (id, parent) => {
        const incoming = new Headers();
        try {
          if (id !== null) incoming.set("x-request-id", id);
          if (parent !== null) incoming.set("traceparent", parent);
        } catch {
          return; // a value no Headers accepts never reaches the server
        }
        const out = relayedHeaders(incoming);
        expect(out["x-request-id"]).toMatch(/^[\w\-=]{1,255}$/);
        if (out.traceparent !== undefined) {
          expect(out.traceparent).toMatch(
            /^(?!ff)[0-9a-f]{2}-(?!0{32})[0-9a-f]{32}-(?!0{16})[0-9a-f]{16}-[0-9a-f]{2}$/,
          );
        }
      }),
      { numRuns: 3000 },
    );
  });
});
