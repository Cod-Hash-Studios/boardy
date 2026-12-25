import { describe, expect, it } from "bun:test";
import { ApiRequestError } from "@app/data/api-client";
import { failureOf } from "../src/lib/api/recovered";

// A server prefetch reports at `error` only what an operator must look at: a refusal is the
// system working, and one the browser recovers from once the page loads is not even a warning.
describe("failureOf", () => {
  it("leaves the session gone and an organization no longer theirs to the browser", () => {
    expect(failureOf(new ApiRequestError({ message: "", status: 401, code: "UNAUTHORIZED" }))).toBe(
      "recovered",
    );
    expect(
      failureOf(new ApiRequestError({ message: "", status: 403, code: "NO_ACTIVE_ORGANIZATION" })),
    ).toBe("recovered");
  });

  it("calls any other 4xx a refusal, a role too low among them", () => {
    for (const error of [
      new ApiRequestError({
        message: "Insufficient permissions",
        status: 403,
        code: "FORBIDDEN",
      }),
      new ApiRequestError({ message: "", status: 404, code: "NOT_FOUND" }),
      new ApiRequestError({ message: "", status: 409, code: "CONFLICT" }),
      new ApiRequestError({ message: "", status: 412, code: "REVISION_CHANGED" }),
      new ApiRequestError({ message: "", status: 429, code: "RATE_LIMITED" }),
    ]) {
      expect(failureOf(error)).toBe("refusal");
    }
  });

  it("calls a 5xx, a network failure, a timeout and a fault in the code an outage", () => {
    for (const error of [
      new ApiRequestError({ message: "", status: 500, code: "INTERNAL_ERROR" }),
      new ApiRequestError({ message: "", status: 503 }),
      new ApiRequestError({ message: "Network error", code: "NETWORK_ERROR" }),
      new ApiRequestError({ message: "Request timed out", code: "TIMEOUT" }),
      new TypeError("x is undefined"),
    ]) {
      expect(failureOf(error)).toBe("outage");
    }
  });
});
