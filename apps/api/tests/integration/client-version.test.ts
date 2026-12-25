import { beforeEach, describe, expect, it } from "bun:test";
import { APP_PLATFORM_HEADER, APP_VERSION_HEADER } from "@app/types";
import { clearTestUser, useRealAuth } from "../helpers/auth-mock";
import { resetDb } from "../helpers/db";
import { createTestApp } from "../helpers/test-app";

/**
 * `.env.test` sets the minimum at 2.0.0 for iOS and 3.1.0 for Android. Every
 * operation is covered by `openapi.test.ts`, "what the shared middleware answers".
 */
const app = createTestApp();

const send = (path: string, method: string, headers: Record<string, string>) =>
  app.request(`http://localhost${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      ...headers,
    },
    ...(method === "POST" ? { body: "{}" } : {}),
  });

const build = (version: string, platform = "ios") => ({
  [APP_VERSION_HEADER]: version,
  [APP_PLATFORM_HEADER]: platform,
});

async function codeOf(response: Response): Promise<string | null> {
  const text = await response.text();
  try {
    return (JSON.parse(text) as { code?: string }).code ?? null;
  } catch {
    return null;
  }
}

describe("a native build's minimum version", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("refuses a build under its platform's minimum, 426 CLIENT_TOO_OLD", async () => {
    for (const [version, platform] of [
      ["1.9.9", "ios"],
      ["3.0.9", "android"],
      ["0.0.0", "ios"],
    ] as const) {
      const response = await send("/api/v1/me", "GET", build(version, platform));
      expect([version, platform, response.status]).toEqual([version, platform, 426]);
      expect(await codeOf(response)).toBe("CLIENT_TOO_OLD");
    }
  });

  it("refuses Better Auth's session read too", async () => {
    const response = await send("/api/auth/get-session", "GET", build("1.0.0"));
    expect(response.status).toBe(426);
    expect(await codeOf(response)).toBe("CLIENT_TOO_OLD");
  });

  it("lets through a build at or above its minimum", async () => {
    for (const [version, platform] of [
      ["2.0.0", "ios"],
      ["10.0.0", "ios"],
      ["3.1.0", "android"],
      ["2.9.9", "ios"],
    ] as const) {
      const response = await send("/api/v1/me", "GET", build(version, platform));
      expect([version, platform, response.status]).toEqual([version, platform, 401]);
    }
  });

  it("judges each platform by its own minimum", async () => {
    expect((await send("/api/v1/me", "GET", build("2.5.0", "ios"))).status).toBe(401);
    expect((await send("/api/v1/me", "GET", build("2.5.0", "android"))).status).toBe(426);
  });

  it("never refuses a request missing a header, or one it cannot read", async () => {
    const passing: Record<string, string>[] = [
      {},
      { [APP_VERSION_HEADER]: "1.0.0" },
      { [APP_PLATFORM_HEADER]: "ios" },
      build("1.0"),
      build("v1.0.0"),
      build("1.0.0-beta"),
      build("1.0.0, 2.0.0"),
      build("x".repeat(500)),
      build("1.0.0", "iOS"),
      build("1.0.0", "Android"),
      build("1.0.0", "web"),
      build("1.0.0", ""),
    ];
    for (const headers of passing) {
      const response = await send("/api/v1/me", "GET", headers);
      expect([headers, response.status]).toEqual([headers, 401]);
    }
  });

  it("answers the configuration, health, the account's deletion, a guest's, and the sign-out", async () => {
    const old = build("1.0.0");
    for (const [method, path] of [
      ["GET", "/api/v1/config"],
      ["HEAD", "/api/v1/config"],
      ["GET", "/health"],
      ["GET", "/health/live"],
      ["POST", "/api/auth/delete-user"],
      ["GET", "/api/auth/delete-user/callback?token=nothing"],
      ["POST", "/api/auth/sign-out"],
      ["POST", "/api/auth/delete-anonymous-user"],
    ] as const) {
      const response = await send(path, method, old);
      expect([method, path, response.status === 426]).toEqual([method, path, false]);
    }
  });

  it("exempts each path by its exact spelling alone", async () => {
    const old = build("1.0.0");
    for (const [method, path] of [
      ["GET", "/api/v1/config/"],
      ["GET", "/api/v1/config/x"],
      ["POST", "/api/v1/config"],
      ["GET", "/api/auth/delete-user"],
      ["POST", "/api/auth/delete-user/"],
      ["POST", "/api/auth/delete-user/x"],
      ["GET", "/api/auth/sign-out"],
    ] as const) {
      const response = await send(path, method, old);
      expect([method, path, response.status]).toEqual([method, path, 426]);
    }
    // Paths are case-sensitive, so nothing serves this one.
    expect((await send("/API/v1/config", "GET", old)).status).toBe(404);
  });
});
