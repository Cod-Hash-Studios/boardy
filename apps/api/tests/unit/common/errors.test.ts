import { describe, expect, it } from "bun:test";
import { pointerSteps, STATUS_OF } from "@app/types";
import fc from "fast-check";
import { codeForStatus } from "../../../src/common/error-handler";
import {
  AppError,
  forbidden,
  invalidCursor,
  issueAt,
  notFound,
  rateLimited,
  unauthorized,
} from "../../../src/common/errors";

describe("AppError", () => {
  it("takes its status from its code", () => {
    const err = new AppError("Transfer first", "SOLE_OWNER_MUST_TRANSFER");
    expect(err.message).toBe("Transfer first");
    expect(err.statusCode).toBe(409);
    expect(err.code).toBe("SOLE_OWNER_MUST_TRANSFER");
  });
});

describe("the shared refusals", () => {
  it("answer their codes' statuses", () => {
    expect(notFound().statusCode).toBe(404);
    expect(notFound("No such user", "USER_NOT_FOUND").code).toBe("USER_NOT_FOUND");
    expect(forbidden("No").statusCode).toBe(403);
    expect(forbidden("Choose one", "NO_ACTIVE_ORGANIZATION").code).toBe("NO_ACTIVE_ORGANIZATION");
    expect(unauthorized().statusCode).toBe(401);
    expect(invalidCursor("Not this list's").statusCode).toBe(400);
  });

  it("say when a rate-limited call may pass, and which limit it went past", () => {
    const throttled = {
      policy: "code-attempts",
      limit: 10,
      windowSeconds: 3600,
      retryAfterSeconds: 42,
    };
    expect(rateLimited("Slow down", throttled).options.headers).toEqual({
      "Retry-After": "42",
      "RateLimit-Policy": '"code-attempts";q=10;w=3600',
      RateLimit: '"code-attempts";r=0;t=42',
    });
  });
});

describe("a framework's refusal", () => {
  it("is answered with a code registered at its own status", () => {
    for (const status of [400, 401, 403, 404, 409, 413, 415, 429, 418, 502]) {
      const code = codeForStatus(status);
      if (code !== "HTTP_ERROR") expect(STATUS_OF[code]).toBe(status as never);
    }
    expect(codeForStatus(418)).toBe("HTTP_ERROR");
  });
});

describe("issueAt", () => {
  it("writes the path as an RFC 6901 JSON pointer", () => {
    expect(issueAt("body", ["lines", 0, "a/b~c"], "m")).toEqual({
      in: "body",
      pointer: "/lines/0/a~1b~0c",
      message: "m",
    });
    expect(issueAt("body", [], "m").pointer).toBe("");
  });

  it("writes a pointer whose steps read back as the path, whatever the keys hold", () => {
    const key = fc.oneof(fc.string(), fc.constantFrom("~", "/", "~1", "~0", "", "~01", "a/b"));
    fc.assert(
      fc.property(fc.array(key, { maxLength: 5 }), (path) => {
        expect(pointerSteps(issueAt("body", path, "m").pointer)).toEqual(path);
      }),
    );
  });
});
