import { beforeEach, describe, expect, it, type Mock, spyOn } from "bun:test";
import { ApiRequestError } from "@app/data/api-client";
import { processErrors } from "@app/utils/error-tally";
import { ApiUnavailableError } from "@/lib/api/server";
import { reportError, reportRefusal, reportRequestError } from "@/lib/observability";

describe("reportError", () => {
  let logged: Mock<typeof console.error>;
  beforeEach(() => {
    logged = spyOn(console, "error").mockImplementation(() => {});
  });

  it("writes no address and no credential, whatever the error or a secret field carries", () => {
    reportError("no account", new Error("lookup failed for olive@example.test"), {
      where: "login",
      ...({ token: "abc" } as object),
    });
    const record = logged.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(record).toMatchObject({
      msg: "no account",
      service: "web",
      error: "lookup failed for [email]",
      token: "[redacted]",
      where: "login",
    });
    expect(JSON.stringify(record)).not.toContain("olive@example.test");
  });

  it("names the API's request when the error is an API call that failed", () => {
    const error = new ApiRequestError({ message: "x", status: 500, requestId: "req-42" });
    reportError("a query failed", error);
    expect(logged.mock.calls[0]?.[1]).toMatchObject({ requestId: "req-42" });
    // An explicit id wins, since the caller knows the request it served.
    reportError("a query failed", error, { requestId: "page-1" });
    expect(logged.mock.calls[1]?.[1]).toMatchObject({ requestId: "page-1" });
  });

  it("keeps its own level and message over context fields of the same name", () => {
    reportError("the real message", new Error("x"), {
      ...({ level: "debug", msg: "forged" } as object),
    });
    const record = logged.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(record.level).toBe("error");
    expect(record.msg).toBe("the real message");
  });
});

describe("reportRefusal", () => {
  // A correct refusal is the system working: an error alert must never count it.
  it("writes the refusal at warn with its status and code, and never as a fault", () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    const failed = spyOn(console, "error").mockImplementation(() => {});
    const before = processErrors.read().last15min;
    reportRefusal(
      "a refusal",
      new ApiRequestError({
        message: "Not a member of the active organization",
        status: 403,
        code: "FORBIDDEN",
        requestId: "req-42",
      }),
      { where: "prefetch" },
    );
    expect(warned.mock.calls[0]?.[1]).toMatchObject({
      level: "warn",
      msg: "a refusal",
      service: "web",
      where: "prefetch",
      status: 403,
      code: "FORBIDDEN",
      error: "Not a member of the active organization",
      requestId: "req-42",
    });
    expect(failed).not.toHaveBeenCalled();
    expect(processErrors.read().last15min).toBe(before);
  });
});

describe("reportRequestError", () => {
  // Per test: the preload restores every spy after each one.
  let logged: Mock<typeof console.error>;
  beforeEach(() => {
    logged = spyOn(console, "error").mockImplementation(() => {});
  });

  function record(): Record<string, unknown> {
    return logged.mock.calls[0]?.[1] as Record<string, unknown>;
  }

  it("names the request, the route, the request id and the digest", () => {
    const error = Object.assign(new Error("boom"), { digest: "4213" });
    reportRequestError(
      error,
      { path: "/fr/elements", method: "GET", headers: { "x-request-id": "req-1" } },
      { routeType: "render", routePath: "/[locale]/(app)/invoices" },
    );
    expect(record()).toMatchObject({
      level: "error",
      msg: "request failed",
      method: "GET",
      where: "render /[locale]/(app)/invoices",
      requestId: "req-1",
      digest: "4213",
      error: "boom",
    });
  });

  it("names the route by its pattern, never the path and its query, which a person typed", () => {
    reportRequestError(
      new Error("boom"),
      { path: "/fr/admin/users?search=Jean%20Dupont", method: "GET", headers: {} },
      { routeType: "render", routePath: "/[locale]/(app)/admin/users" },
    );
    expect(record().where).toBe("render /[locale]/(app)/admin/users");
    expect(JSON.stringify(record())).not.toContain("Jean");
  });

  it("leaves out a request id that is not a single value, and a missing digest", () => {
    reportRequestError(
      new Error("boom"),
      { path: "/fr", method: "GET", headers: { "x-request-id": ["a", "b"] } },
      { routeType: "proxy", routePath: "/" },
    );
    expect(record()).not.toHaveProperty("requestId");
    expect(record()).not.toHaveProperty("digest");
  });

  it("says a refusal of the API's as one, and never as a fault", () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    reportRequestError(
      Object.assign(new ApiUnavailableError(429), { digest: "123" }),
      { path: "/fr/partage/abc", method: "GET", headers: { "x-request-id": "req-1" } },
      { routeType: "render", routePath: "/[locale]/shared/[token]" },
    );
    expect(logged).not.toHaveBeenCalled();
    expect(warned.mock.calls[0]?.[1]).toMatchObject({
      level: "warn",
      status: 429,
      where: "render /[locale]/shared/[token]",
      requestId: "req-1",
      digest: "123",
    });
    reportRequestError(
      new ApiUnavailableError(503),
      { path: "/fr", method: "GET", headers: {} },
      { routeType: "render", routePath: "/" },
    );
    expect(record()).toMatchObject({ level: "error" });
  });

  it("stays quiet when the browser left before the render finished", () => {
    // React's reason when a cancelled navigation or prefetch closes the response mid-render.
    reportRequestError(
      new Error("The destination stream closed early."),
      { path: "/fr/dashboard", method: "GET", headers: {} },
      { routeType: "render", routePath: "/[locale]/dashboard" },
    );
    expect(logged).not.toHaveBeenCalled();
  });
});
