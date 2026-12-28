import { afterEach, describe, expect, it } from "bun:test";
import type { PublicConfigDTO } from "@app/types/modules/auth/dto";
import { setSignInOptions } from "../../../../src/modules/auth/sign-in-options";
import { expectSuccess } from "../../../helpers/assertions";
import { GET } from "../../../helpers/request";
import { createTestApp } from "../../../helpers/test-app";

const app = createTestApp();

describe("GET /api/v1/config", () => {
  let restore: () => void = () => {};
  afterEach(() => restore());

  it("is public and reports which sign-in methods are enabled", async () => {
    restore = setSignInOptions({ anonymous: false });
    const { status, json } = await GET(app, "/api/v1/config");
    expect(status).toBe(200);
    expectSuccess<PublicConfigDTO>(json);
    // .env.test names Google's web client without its secret: web redirect off, phone tokens on.
    // It names no Apple web client nor GitHub app: neither button shows on the web.
    expect(json.data).toEqual({
      // .env.test's AUTH_TEST_OTP, a loopback origin's alone.
      auth: {
        google: false,
        googleIdToken: true,
        apple: true,
        appleWeb: false,
        github: false,
        anonymous: false,
        testCode: "123456",
      },
      // .env.test's minimums and stores.
      mobile: {
        ios: { minimumVersion: "2.0.0", storeUrl: "https://apps.apple.com/app/id123456789" },
        android: {
          minimumVersion: "3.1.0",
          storeUrl: "https://play.google.com/store/apps/details?id=com.example.testapp",
        },
      },
      // .env.test sets no FCM_WEB_*: web push is off, and the web shows no switch.
      push: { web: null },
      // .env.test configures no store: no origin, and the web's CSP allows none.
      storage: { readOrigin: null },
      // The screens' own origin, its local default.
      screens: { origin: "http://localhost:3003" },
      // .env.test names no runner: the web shows nothing of a hosted agent.
      hostedAgent: false,
    });
  });

  it("reports the guest's account as the product's switch says", async () => {
    restore = setSignInOptions({ anonymous: true });
    const { json } = await GET<{ data: PublicConfigDTO }>(app, "/api/v1/config");
    expect(json.data.auth.anonymous).toBe(true);
  });

  it("is documented as public: no session is asked of it", async () => {
    const { json } = await GET<{
      paths: Record<string, Record<string, { security?: unknown[] }>>;
    }>(app, "/api/v1/openapi.json");
    expect(json.paths["/api/v1/config"]?.get?.security).toEqual([]);
  });
});
