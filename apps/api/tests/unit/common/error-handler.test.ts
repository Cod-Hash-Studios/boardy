import { describe, expect, it } from "bun:test";
import type { ApiError } from "@app/types";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { errorHandler, HANDLER_ANSWERS } from "../../../src/common/error-handler";
import { AppError, rateLimited, SESSION_CHALLENGE, unauthorized } from "../../../src/common/errors";
import { expectFail } from "../../helpers/assertions";
import { GET } from "../../helpers/request";

const app = new Hono();
app.onError(errorHandler);
app.get("/app-error", () => {
  throw new AppError("Nope", "SOLE_OWNER_MUST_TRANSFER");
});
app.get("/rate-limited", () => {
  throw rateLimited("Slow down", {
    policy: "writes",
    limit: 120,
    windowSeconds: 60,
    retryAfterSeconds: 30,
  });
});
app.get("/http-exception", () => {
  throw new HTTPException(413, { message: "Payload too large" });
});
app.get("/boom", () => {
  throw new Error("secret internals");
});

/** Shaped like Better Auth's `APIError`, without importing the auth instance. */
function apiError(statusCode: number, message: string, headers?: HeadersInit): Error {
  const error = new Error(message) as Error & {
    statusCode: number;
    body: { message: string };
    headers?: HeadersInit;
  };
  error.name = "APIError";
  error.statusCode = statusCode;
  error.body = { message };
  if (headers) error.headers = headers;
  return error;
}

app.get("/unauthorized", () => {
  throw unauthorized();
});
app.get("/auth-401", () => {
  throw apiError(401, "Unauthorized");
});
app.get("/http-401", () => {
  throw new HTTPException(401, { message: "Unauthorized" });
});
app.get("/auth-429", () => {
  throw apiError(429, "Too many requests", { "retry-after": "60" });
});
app.get("/auth-503", () => {
  throw apiError(503, "postgres://app:s3cr3t@db-prod-1.internal:5432 unreachable");
});
app.get("/auth-bad-status", () => {
  throw apiError(0, "nonsense status");
});
app.get("/impostor", () => {
  const error = new Error("ECONNREFUSED 10.0.0.5:5432") as Error & { statusCode: number };
  error.statusCode = 400;
  throw error;
});
app.get("/http-exception-500", () => {
  throw new HTTPException(504, { message: "upstream db-prod-1.internal:5432 timed out" });
});

describe("errorHandler", () => {
  it("answers an AppError as Problem Details, with its code's own status", async () => {
    const { status, json, raw } = await GET<ApiError>(app, "/app-error");
    expect(status).toBe(409);
    expect(raw.headers.get("content-type")).toBe("application/problem+json");
    expect(json).toEqual({
      type: "about:blank",
      title: "Conflict",
      status: 409,
      detail: "Nope",
      code: "SOLE_OWNER_MUST_TRANSFER",
    });
  });

  it("forwards the headers an AppError carries", async () => {
    const { status, json, raw } = await GET<ApiError>(app, "/rate-limited");
    expect(status).toBe(429);
    expectFail(json, "RATE_LIMITED");
    expect(raw.headers.get("retry-after")).toBe("30");
    expect(raw.headers.get("ratelimit-policy")).toBe('"writes";q=120;w=60');
    expect(raw.headers.get("ratelimit")).toBe('"writes";r=0;t=30');
  });

  it("maps Hono HTTPException into Problem Details", async () => {
    const { status, json } = await GET<ApiError>(app, "/http-exception");
    expect(status).toBe(413);
    expectFail(json, "PAYLOAD_TOO_LARGE");
    expect(json.detail).toBe("Payload too large");
  });

  it("hides unexpected errors behind a generic 500", async () => {
    const originalError = console.error;
    console.error = () => {};
    try {
      const { status, json } = await GET<ApiError>(app, "/boom");
      expect(status).toBe(500);
      expect(json).toEqual({
        type: "about:blank",
        title: "Internal Server Error",
        status: 500,
        detail: "Internal server error",
        code: "INTERNAL_ERROR",
      });
    } finally {
      console.error = originalError;
    }
  });

  it.each(["/unauthorized", "/auth-401", "/http-401"])(
    "challenges every 401 with WWW-Authenticate, as RFC 9110 requires (%s)",
    async (path) => {
      const { status, raw } = await GET(app, path);
      expect(status).toBe(401);
      expect(raw.headers.get("www-authenticate")).toBe(SESSION_CHALLENGE);
    },
  );

  it("challenges nothing but a 401", async () => {
    const { raw } = await GET(app, "/app-error");
    expect(raw.headers.get("www-authenticate")).toBeNull();
  });

  it("maps a Better Auth APIError to its own status, and forwards its headers", async () => {
    const { status, json, raw } = await GET<ApiError>(app, "/auth-429");
    expect(status).toBe(429);
    expectFail(json, "RATE_LIMITED");
    expect(json.detail).toBe("Too many requests");
    // A 429 without `Retry-After` tells a client it is limited, not for how long.
    expect(raw.headers.get("retry-after")).toBe("60");
  });

  it("hides the message of a 5xx Better Auth error", async () => {
    const { status, json } = await GET<ApiError>(app, "/auth-503");
    expect(status).toBe(503);
    expect(json.detail).toBe("Internal server error");
    expect(json.detail).not.toContain("s3cr3t");
  });

  it("answers 500 rather than throwing when the status is out of range", async () => {
    const { status } = await GET<ApiError>(app, "/auth-bad-status");
    expect(status).toBe(500);
  });

  it("does not mistake an ordinary error carrying statusCode for an auth error", async () => {
    // A numeric `statusCode` alone is no auth error. Without the name check this
    // would answer with its message at that status.
    const { status, json } = await GET<ApiError>(app, "/impostor");
    expect(status).toBe(500);
    expect(json.detail).toBe("Internal server error");
    expect(json.detail).not.toContain("10.0.0.5");
  });

  it("hides the message of a 5xx HTTPException", async () => {
    const { status, json } = await GET<ApiError>(app, "/http-exception-500");
    expect(status).toBe(504);
    expect(json.detail).toBe("Internal server error");
    expect(json.detail).not.toContain("db-prod-1.internal");
  });
});

/**
 * Told apart by the request: deleting or changing a row another points at is 409, creating
 * one that names a missing row is 400 with an issue.
 */
describe("a foreign-key violation", () => {
  // Wrapped as Drizzle wraps the driver's error: the code is one level down.
  const violation = () =>
    Object.assign(new Error("Failed query"), {
      cause: Object.assign(new Error("violates foreign key constraint"), { code: "23503" }),
    });
  const fk = new Hono();
  fk.onError(errorHandler);
  fk.on(["POST", "PUT", "PATCH", "DELETE"], ["/rows", "/rows/:id"], () => {
    throw violation();
  });

  it.each(["DELETE", "PATCH"])(
    "answers a %s a dependent row blocks 409 CONFLICT",
    async (method) => {
      const raw = await fk.request("/rows/1", { method });
      expect(raw.status).toBe(409);
      expectFail(await raw.json(), "CONFLICT");
    },
  );

  it.each(["POST", "PUT"])(
    "answers a %s naming a missing row 400, with an issue on its body",
    async (method) => {
      const raw = await fk.request("/rows", { method });
      expect(raw.status).toBe(400);
      const json = (await raw.json()) as ApiError;
      expectFail(json, "VALIDATION_ERROR");
      expect(json.issues).toEqual([{ in: "body", pointer: "", message: json.detail }]);
    },
  );
});

describe("a value Postgres refuses", () => {
  // A malformed value, a date or a number out of range: the caller's mistake, never a fault.
  it.each(["22P02", "22008", "22007", "22003"])("(%s) answers 400", async (code) => {
    const refused = new Hono();
    refused.onError(errorHandler);
    refused.get("/rows", () => {
      throw Object.assign(new Error("Failed query"), {
        cause: Object.assign(new Error("out of range"), { code }),
      });
    });
    const raw = await refused.request("/rows");
    expect(raw.status).toBe(400);
    expectFail(await raw.json(), "VALIDATION_ERROR");
  });
});

/**
 * Every operation documents `HANDLER_ANSWERS`: errors a route raises without meaning to,
 * such as a fault, a database rule or a lost lock, on every method.
 */
describe("the answers the handler documents", () => {
  const sqlError = (code: string) =>
    Object.assign(new Error("Failed query"), { cause: Object.assign(new Error(code), { code }) });
  const raised: Record<string, () => Error> = {
    "an unexpected error": () => new Error("secret internals"),
    "a unique violation": () => sqlError("23505"),
    "a foreign-key violation": () => sqlError("23503"),
    "a malformed value": () => sqlError("22P02"),
    "a date out of range": () => sqlError("22008"),
    "a malformed date": () => sqlError("22007"),
    "a number out of range": () => sqlError("22003"),
    "a deadlock": () => sqlError("40P01"),
    "a lock timeout": () => sqlError("55P03"),
    "a serialization failure": () => sqlError("40001"),
  };
  const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"];
  const declared: readonly string[] = HANDLER_ANSWERS;

  it.each(Object.keys(raised))("answers %s with a declared code, on every method", async (name) => {
    const failing = new Hono();
    failing.onError(errorHandler);
    failing.on(methods, "/rows/:id", () => {
      throw raised[name]?.();
    });
    const originalError = console.error;
    console.error = () => {};
    try {
      const answered: string[] = [];
      for (const method of methods) {
        const json = (await (await failing.request("/rows/1", { method })).json()) as ApiError;
        if (!declared.includes(json.code)) answered.push(`${method}: ${json.code}`);
      }
      expect(answered).toEqual([]);
    } finally {
      console.error = originalError;
    }
  });
});
