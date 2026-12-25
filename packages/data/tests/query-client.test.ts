import { describe, expect, it } from "bun:test";
import { ApiRequestError, errorHeadersOf } from "../src/api-client";
import { MAX_RETRY_WAIT_MS, retryDelay, shouldRetry } from "../src/query-client";

const failed = (status: number, retryAfterSeconds?: number) =>
  new ApiRequestError({
    message: "x",
    status,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  });

describe("errorHeadersOf", () => {
  const now = Date.parse("2026-10-24T12:00:00Z");

  it("reads Retry-After in seconds or as an HTTP date, and the ETag and request id", () => {
    expect(
      errorHeadersOf(new Headers({ "retry-after": "7", etag: '"4"', "x-request-id": "r-1" }), now),
    ).toEqual({ retryAfterSeconds: 7, etag: '"4"', requestId: "r-1" });
    expect(
      errorHeadersOf(new Headers({ "retry-after": "Sat, 24 Oct 2026 12:00:30 GMT" }), now),
    ).toEqual({ retryAfterSeconds: 30 });
  });

  it("never waits a date already past, and ignores what is neither", () => {
    expect(
      errorHeadersOf(new Headers({ "retry-after": "Sat, 24 Oct 2026 11:00:00 GMT" }), now),
    ).toEqual({ retryAfterSeconds: 0 });
    expect(errorHeadersOf(new Headers({ "retry-after": "soon" }), now)).toEqual({});
    expect(errorHeadersOf(new Headers(), now)).toEqual({});
  });
});

describe("shouldRetry", () => {
  it("retries once what a retry can fix: no answer, or a 5xx", () => {
    expect(shouldRetry(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(shouldRetry(0, failed(500))).toBe(true);
    expect(shouldRetry(1, failed(500))).toBe(false);
  });

  it("never retries a 4xx", () => {
    expect(shouldRetry(0, failed(404))).toBe(false);
  });

  it("retries a 503 that asks for a short wait, and not one that asks for a long one", () => {
    expect(shouldRetry(0, failed(503, 2))).toBe(true);
    expect(shouldRetry(0, failed(503, MAX_RETRY_WAIT_MS / 1000 + 1))).toBe(false);
  });
});

describe("retryDelay", () => {
  it("waits what a 503's Retry-After asked, and a second otherwise", () => {
    expect(retryDelay(0, failed(503, 3))).toBe(3000);
    expect(retryDelay(0, failed(503))).toBe(1000);
    expect(retryDelay(0, failed(500, 3))).toBe(1000);
  });
});
