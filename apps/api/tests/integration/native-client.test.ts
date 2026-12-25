import { beforeEach, describe, expect, it } from "bun:test";
import { ORGANIZATION_HEADER } from "@app/types";
import type { BetterAuthPlugin } from "better-auth";
import { env } from "../../src/config/env";
import { auth } from "../../src/modules/auth/config";
import { setSignInOptions } from "../../src/modules/auth/sign-in-options";
import { clearTestUser, useRealAuth } from "../helpers/auth-mock";
import { resetDb } from "../helpers/db";
import { signUpWithOrganization } from "../helpers/real-auth";
import { createTestApp } from "../helpers/test-app";

/**
 * The Expo app sends its cookie by hand, `expo-origin`, no `Origin` or
 * `Sec-Fetch-Site`, and JSON content type on every POST. It must pass where a browser's cross-site request does not.
 */
const app = createTestApp();

const scheme = () => `${env.MOBILE_APP_SCHEME}://`;

describe("a native client", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  function native(path: string, cookie: string, headers: Record<string, string> = {}) {
    return app.request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        cookie,
        "expo-origin": scheme(),
        "content-type": "application/json",
        ...headers,
      },
    });
  }

  it("is answered on a body-less POST of /api/v1, its session cookie and JSON content type sent by hand", async () => {
    const { client, organizationId } = await signUpWithOrganization(
      app,
      "native@example.test",
      "Native",
    );
    // The realtime stream, opened as the app opens it: a POST with no body.
    const opened = await native("/api/v1/realtime", client.cookieHeader(), {
      [ORGANIZATION_HEADER]: organizationId,
    });
    expect(opened.status).toBe(200);
    await opened.body?.cancel();

    // Without the JSON type, the CSRF guard sees a form and a request with no `Origin` cannot pass.
    const formLike = await app.request("http://localhost/api/v1/realtime", {
      method: "POST",
      headers: {
        cookie: client.cookieHeader(),
        "expo-origin": scheme(),
        [ORGANIZATION_HEADER]: organizationId,
      },
    });
    expect(formLike.status).toBe(403);
  });

  /** Better Auth skips its origin check under `NODE_ENV=test`, so these cases turn it back on. */
  async function withOriginCheck<T>(run: () => Promise<T>): Promise<T> {
    const context = await auth.$context;
    const skipped = context.skipOriginCheck;
    context.skipOriginCheck = false;
    try {
      return await run();
    } finally {
      context.skipOriginCheck = skipped;
    }
  }

  /** `expoOrigin: null` sends none. */
  const SIGN_OUTS: { as: string; expoOrigin: string | null; origin?: string; status: number }[] = [
    { as: "the Expo client, naming the app's scheme", expoOrigin: scheme(), status: 200 },
    { as: "a request naming no origin", expoOrigin: null, status: 403 },
    {
      as: "a request naming a page's origin in expo-origin",
      expoOrigin: "https://evil.example",
      status: 403,
    },
    {
      as: "a page's request, whose Origin wins over expo-origin",
      expoOrigin: scheme(),
      origin: "https://evil.example",
      status: 403,
    },
  ];

  for (const [index, { as, expoOrigin, origin, status }] of SIGN_OUTS.entries()) {
    it(`signs out with Better Auth's origin check on: ${as} answers ${status}`, async () => {
      const { client } = await signUpWithOrganization(
        app,
        `out-${index}@example.test`,
        `Out ${index}`,
      );
      const out = await withOriginCheck(async () =>
        app.request("http://localhost/api/auth/sign-out", {
          method: "POST",
          headers: {
            cookie: client.cookieHeader(),
            "content-type": "application/json",
            ...(expoOrigin === null ? {} : { "expo-origin": expoOrigin }),
            ...(origin === undefined ? {} : { origin }),
          },
        }),
      );
      expect(out.status).toBe(status);
      // Once signed out, the cookie reads no profile.
      const me = await app.request("http://localhost/api/v1/me", {
        headers: { cookie: client.cookieHeader() },
      });
      expect(me.status).toBe(status === 200 ? 401 : 200);
    });
  }

  /**
   * A guest's sign-in sends no cookie, so Better Auth's form check (on `/sign-in/anonymous` since
   * 1.7.27) reads the `Origin`, which `expo()` fills from `expo-origin` when none is sent.
   */
  const GUEST_SIGN_INS: { as: string; expoOrigin?: string; origin?: string; status: number }[] = [
    { as: "the Expo client, naming the app's scheme", expoOrigin: scheme(), status: 200 },
    {
      as: "a page's request from an untrusted origin",
      origin: "https://evil.example",
      status: 403,
    },
    {
      as: "a page's request, whose Origin wins over expo-origin",
      expoOrigin: scheme(),
      origin: "https://evil.example",
      status: 403,
    },
  ];

  for (const { as, expoOrigin, origin, status } of GUEST_SIGN_INS) {
    it(`opens a guest's session with Better Auth's origin check on: ${as} answers ${status}`, async () => {
      const restore = setSignInOptions({ anonymous: true });
      const opened = await withOriginCheck(async () =>
        app.request("http://localhost/api/auth/sign-in/anonymous", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(expoOrigin === undefined ? {} : { "expo-origin": expoOrigin }),
            ...(origin === undefined ? {} : { origin }),
          },
          body: "{}",
        }),
      ).finally(restore);
      expect(opened.status).toBe(status);
    });
  }

  it("is served by the Expo plugin without the hooks that put a session cookie in a redirect", () => {
    const plugin: BetterAuthPlugin | undefined = auth.options.plugins.find(
      ({ id }) => id === "expo",
    );
    expect(plugin?.id).toBe("expo");
    expect(plugin?.hooks?.after ?? []).toEqual([]);
  });

  it("names a trusted origin with its scheme, and a page's origin stays untrusted", async () => {
    const context = await auth.$context;
    expect(context.isTrustedOrigin(scheme())).toBe(true);
    expect(context.isTrustedOrigin(env.BETTER_AUTH_URL)).toBe(true);
    expect(context.isTrustedOrigin("https://evil.example")).toBe(false);
  });
});

describe("a cross-site page", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("sends a body-less form POST to sign-out, refused before Better Auth, expo() on", async () => {
    const { client } = await signUpWithOrganization(app, "victim@example.test", "Victim");
    for (const type of ["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"]) {
      const res = await app.request("http://localhost/api/auth/sign-out", {
        method: "POST",
        headers: {
          cookie: client.cookieHeader(),
          "content-type": type,
          origin: "https://evil.example",
        },
      });
      expect({ type, status: res.status }).toEqual({ type, status: 403 });
    }
    // Still signed in.
    expect((await client.call("/api/v1/me")).status).toBe(200);
  });

  it("is answered no CORS on a preflight, to /api/v1 and to /api/auth", async () => {
    for (const path of ["/api/v1/me", "/api/auth/sign-out"]) {
      const res = await app.request(`http://localhost${path}`, {
        method: "OPTIONS",
        headers: {
          origin: "https://evil.example",
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type, expo-origin",
        },
      });
      const cors = [...res.headers.keys()].filter((name) => name.startsWith("access-control-"));
      expect({ path, cors }).toEqual({ path, cors: [] });
    }
  });
});
