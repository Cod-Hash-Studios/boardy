import { describe, expect, it } from "bun:test";
import { LIMITS } from "@app/types";
import IDENTITY from "@app/types/identity";
import { exportPKCS8, generateKeyPair } from "jose";
import { EnvError, parseEnv, secretNames, sessionCookiePrefix } from "../../../src/config/env";
import { productionSecretProblem, vendorSecret } from "../../../src/config/secrets";

const STRONG_SECRET =
  "k9Vb2xQ7Lm4Rt8Zw1Pa5Yc3Ne6Hd2Sf2Gu9Jq4Wv7Bx1Mz5Tp8Kr3Lh6Dn3Cy2Fa7Gh1Jk5Lm9Np3Qr6St"; // gitleaks:allow, a value made up for this test

const dev = {
  NODE_ENV: "development",
  DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/app",
  BETTER_AUTH_SECRET: "change-me-to-a-64-char-secret-change-me-to-a-64-char-secret",
  BETTER_AUTH_URL: "http://localhost:3000",
};

const prod = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://u:p@db.internal:5432/app",
  BETTER_AUTH_SECRET: STRONG_SECRET,
  BETTER_AUTH_URL: "https://app.example.com",
  RESEND_API_KEY: "re_123",
  EMAIL_FROM: "App <hello@myapp.io>",
};

describe("parseEnv", () => {
  it("accepts a development configuration with defaults", () => {
    const env = parseEnv(dev);
    expect(env.PORT).toBe(3001);
    expect(env.authOrigin).toBe("http://localhost:3000");
    expect(env.googleEnabled).toBe(false);
    expect(env.isProduction).toBe(false);
  });

  it("takes a native app's own scheme, never one a browser serves pages from", () => {
    expect(parseEnv({ ...dev, MOBILE_APP_SCHEME: "my-app" }).MOBILE_APP_SCHEME).toBe("my-app");
    for (const scheme of [
      "https",
      "http",
      "javascript",
      "data",
      "chrome-extension",
      "moz-extension",
      "safari-web-extension",
      "My-App",
      "1app",
      "app://",
    ]) {
      expect(() => parseEnv({ ...dev, MOBILE_APP_SCHEME: scheme })).toThrow(EnvError);
    }
  });

  it("maps API_PORT onto PORT for the shared root .env", () => {
    expect(parseEnv({ ...dev, API_PORT: "4100" }).PORT).toBe(4100);
    expect(parseEnv({ ...dev, API_PORT: "4100", PORT: "5000" }).PORT).toBe(5000);
  });

  it("requires NODE_ENV: every production invariant depends on it", () => {
    const { NODE_ENV: _omit, ...withoutEnv } = dev;
    expect(() => parseEnv(withoutEnv)).toThrow(EnvError);
  });

  it("refuses a test code in production, so the development sign-in never ships", () => {
    // The sign-in page links to the development sign-in only while the API publishes this code.
    expect(() => parseEnv({ ...prod, AUTH_TEST_OTP: "123456" })).toThrow("AUTH_TEST_OTP");
    expect(parseEnv(prod).AUTH_TEST_OTP).toBeUndefined();
  });

  it("accepts a sound production configuration", () => {
    const env = parseEnv(prod);
    expect(env.isProduction).toBe(true);
  });

  it("names no CDN by default, cloudflare's on demand, and refuses a typo", () => {
    expect(parseEnv(dev).TRUSTED_PROXIES.check("162.158.20.7", "ipv4")).toBe(false);
    expect(parseEnv(dev).TRUSTED_PROXIES.check("10.0.3.4", "ipv4")).toBe(false);
    const cloudflare = parseEnv({ ...prod, TRUSTED_PROXIES: "cloudflare" }).TRUSTED_PROXIES;
    expect(cloudflare.check("162.158.20.7", "ipv4")).toBe(true);
    expect(() => parseEnv({ ...prod, TRUSTED_PROXIES: "cloudfare" })).toThrow("TRUSTED_PROXIES");
  });

  it("trusts the app's origin and those it had before, each an https origin in production", () => {
    expect(parseEnv(prod).appOrigins).toEqual([parseEnv(prod).authOrigin]);
    const moved = parseEnv({
      ...prod,
      FORMER_APP_ORIGINS: "https://old.example, https://older.example",
    });
    expect(moved.appOrigins).toEqual([
      moved.authOrigin,
      "https://old.example",
      "https://older.example",
    ]);
    for (const wrong of ["old.example", "https://old.example/", "http://old.example", "*"])
      expect(() => parseEnv({ ...prod, FORMER_APP_ORIGINS: wrong })).toThrow("FORMER_APP_ORIGINS");
  });

  it("refuses placeholder or short secrets in production", () => {
    expect(() => parseEnv({ ...prod, BETTER_AUTH_SECRET: dev.BETTER_AUTH_SECRET })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
    expect(() => parseEnv({ ...prod, BETTER_AUTH_SECRET: "a".repeat(40) })).toThrow(/64\+/);
  });

  it("takes a minted secret holding a run of digits by chance, and refuses one character repeated", () => {
    const lucky = `${STRONG_SECRET.slice(0, 30)}0000${STRONG_SECRET.slice(34)}`;
    expect(parseEnv({ ...prod, BETTER_AUTH_SECRET: lucky }).BETTER_AUTH_SECRET).toBe(lucky);
    expect(() => parseEnv({ ...prod, BETTER_AUTH_SECRET: "k".repeat(64) })).toThrow(/64\+/);
  });

  it("reads each AI endpoint's key", () => {
    const env = parseEnv({ ...dev, AI_API_KEYS: "openai-eu=sk-1, mistral-eu=sk-2" });
    expect(env.AI_API_KEYS).toEqual({ "openai-eu": "sk-1", "mistral-eu": "sk-2" });
    expect(() => parseEnv({ ...dev, AI_API_KEYS: "sk-without-endpoint" })).toThrow(
      /<endpoint>=<key>/,
    );
  });

  it("reads the object store's four settings together or none, https in production", () => {
    const store = {
      STORAGE_ENDPOINT: "http://localhost:9000",
      STORAGE_BUCKET: "app",
      STORAGE_ACCESS_KEY_ID: "storage",
      STORAGE_SECRET_ACCESS_KEY: "storage-dev-password",
    };
    expect(parseEnv(dev).storage).toBeNull();
    expect(parseEnv({ ...dev, ...store }).storage).toEqual({
      endpoint: "http://localhost:9000",
      bucket: "app",
      accessKeyId: "storage",
      secretAccessKey: "storage-dev-password",
      region: "us-east-1",
    });
    expect(() => parseEnv({ ...dev, STORAGE_BUCKET: "app" })).toThrow(/set together, or none/);
    expect(() => parseEnv({ ...prod, ...store })).toThrow(/STORAGE_ENDPOINT must be https/);
    const https = { ...store, STORAGE_ENDPOINT: "https://s3.eu-central-1.amazonaws.com" };
    expect(parseEnv({ ...prod, ...https }).storage?.endpoint).toBe(https.STORAGE_ENDPOINT);
  });

  it("reads FCM's three settings together or none, its key however it was pasted", async () => {
    const { privateKey } = await generateKeyPair("RS256", { extractable: true });
    const pem = await exportPKCS8(privateKey);
    const account = { FCM_PROJECT_ID: "app-push", FCM_CLIENT_EMAIL: "push@app-push.iam.test" };
    expect(parseEnv(dev).fcm).toBeNull();
    for (const pasted of [
      pem,
      pem.replaceAll("\n", "\\n"),
      pem.replaceAll("\n", "\r\n"),
      JSON.stringify({ type: "service_account", private_key: pem }),
    ])
      expect(parseEnv({ ...dev, ...account, FCM_PRIVATE_KEY: pasted }).fcm).toEqual({
        projectId: "app-push",
        clientEmail: "push@app-push.iam.test",
        privateKey: `${pem.trim()}\n`,
      });
    expect(() => parseEnv({ ...dev, FCM_PROJECT_ID: "app-push" })).toThrow(/set together, or none/);
    expect(() => parseEnv({ ...dev, ...account })).toThrow(/set together, or none/);
    expect(() => parseEnv({ ...dev, ...account, FCM_PRIVATE_KEY: "a-key" })).toThrow(
      /FCM_PRIVATE_KEY is no PKCS #8 key/,
    );
  });

  it("reads Sign in with Apple's four web settings together or none, its key a PKCS #8 PEM", async () => {
    const { privateKey } = await generateKeyPair("ES256", { extractable: true });
    const pem = await exportPKCS8(privateKey);
    const web = {
      APPLE_WEB_CLIENT_ID: "com.example.web",
      APPLE_TEAM_ID: "TEAM",
      APPLE_KEY_ID: "KEY",
    };
    expect(parseEnv(dev).appleWeb).toBeNull();
    expect(
      parseEnv({ ...dev, ...web, APPLE_PRIVATE_KEY: pem.replaceAll("\n", "\\n") }).appleWeb,
    ).toEqual({
      clientId: "com.example.web",
      teamId: "TEAM",
      keyId: "KEY",
      privateKey: `${pem.trim()}\n`,
    });
    expect(() => parseEnv({ ...dev, ...web })).toThrow(
      /APPLE_PRIVATE_KEY are set together, or none/,
    );
    expect(() => parseEnv({ ...dev, ...web, APPLE_PRIVATE_KEY: "a-key" })).toThrow(
      /APPLE_PRIVATE_KEY is no PKCS #8 key/,
    );
  });

  it("turns GitHub on with both its client id and secret alone", () => {
    expect(parseEnv(dev).githubEnabled).toBe(false);
    expect(parseEnv({ ...dev, GITHUB_CLIENT_ID: "Iv1.client" }).githubEnabled).toBe(false);
    expect(
      parseEnv({ ...dev, GITHUB_CLIENT_ID: "Iv1.client", GITHUB_CLIENT_SECRET: "secret" })
        .githubEnabled,
    ).toBe(true);
  });

  it("reads the web's five public Firebase keys together or none, of FCM's own project, and only beside its account", async () => {
    const web = {
      FCM_WEB_API_KEY: "web-api-key",
      FCM_WEB_PROJECT_ID: "app-push",
      FCM_WEB_MESSAGING_SENDER_ID: "1234567890",
      FCM_WEB_APP_ID: "1:1234567890:web:abc",
      FCM_WEB_VAPID_KEY: "BPublicVapidKey",
    };
    const { privateKey } = await generateKeyPair("RS256", { extractable: true });
    const account = {
      FCM_PROJECT_ID: "app-push",
      FCM_CLIENT_EMAIL: "push@app-push.iam.test",
      FCM_PRIVATE_KEY: await exportPKCS8(privateKey),
    };
    expect(parseEnv(dev).webPush).toBeNull();
    expect(parseEnv({ ...dev, ...web, ...account }).webPush).toEqual({
      apiKey: "web-api-key",
      projectId: "app-push",
      messagingSenderId: "1234567890",
      appId: "1:1234567890:web:abc",
      vapidKey: "BPublicVapidKey",
    });
    // No sender, no browser registered: its installation would reach Google for nothing.
    const alone = parseEnv({ ...dev, ...web });
    expect(alone.webPush).toBeNull();
    expect(alone.webPushKeysAlone).toBe(true);
    expect(() => parseEnv({ ...dev, FCM_WEB_VAPID_KEY: "BPublicVapidKey" })).toThrow(
      /FCM_WEB_APP_ID and FCM_WEB_VAPID_KEY are set together, or none/,
    );
    expect(() =>
      parseEnv({ ...dev, ...web, ...account, FCM_PROJECT_ID: "another-project" }),
    ).toThrow(/FCM_WEB_PROJECT_ID names another project than FCM_PROJECT_ID/);
  });

  it("asks a vendor for callbacks with a secret, on a public origin alone", () => {
    expect(parseEnv(dev).aiCallbackOrigin).toBeNull();
    const secret = "a-webhook-secret-of-thirty-two-chars-or-more";
    expect(parseEnv({ ...dev, AI_WEBHOOK_SECRET: secret }).aiCallbackOrigin).toBeNull();
    expect(parseEnv({ ...prod, AI_WEBHOOK_SECRET: STRONG_SECRET }).aiCallbackOrigin).toBe(
      "https://app.example.com",
    );
    expect(() => parseEnv({ ...prod, AI_WEBHOOK_SECRET: secret })).toThrow(/AI_WEBHOOK_SECRET/);
  });

  it("hosts agents once the runner's address and its token are both set", () => {
    const token = "runner-token-of-the-tests-0123456789";
    expect(parseEnv(dev).runner).toBeNull();
    expect(
      parseEnv({ ...dev, RUNNER_URL: "http://runner:3004/", RUNNER_TOKEN: token }).runner,
    ).toEqual({ url: "http://runner:3004", token });
    for (const alone of [{ RUNNER_URL: "http://runner:3004" }, { RUNNER_TOKEN: token }])
      expect(() => parseEnv({ ...dev, ...alone })).toThrow("RUNNER_URL and RUNNER_TOKEN");
  });

  it("holds a secret we mint to the production bar", () => {
    const weak = "a-webhook-secret-of-thirty-two-chars-or-more";
    const names = secretNames("minted");
    expect(names).toEqual([
      "MONITOR_TOKEN",
      "MONITOR_STATS_KEY",
      "AI_WEBHOOK_SECRET",
      "NOTIFICATIONS_UNSUBSCRIBE_SECRET",
      "SCREENS_SIGNING_SECRET",
      "RUNNER_TOKEN",
    ]);
    for (const name of names) {
      // Set with its address, or not at all.
      const beside = name === "RUNNER_TOKEN" ? { RUNNER_URL: "http://runner:3004" } : {};
      expect(parseEnv({ ...dev, ...beside, [name]: weak })[name]).toBe(weak);
      expect(() => parseEnv({ ...prod, ...beside, [name]: weak })).toThrow(
        new RegExp(`${name} must be 64\\+ random chars`),
      );
      expect(parseEnv({ ...prod, ...beside, [name]: STRONG_SECRET })[name]).toBe(STRONG_SECRET);
    }
    // Unset, each boots with its route or feature off, never weakly guarded.
    for (const name of names) expect(parseEnv(prod)[name]).toBeUndefined();
  });

  it("holds a vendor's secret to its scheme's form, and refuses a placeholder in production", () => {
    // Standard Webhooks' own example key, 24 bytes: the vendor's length, not ours.
    const issued = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"; // gitleaks:allow, the scheme's published example
    const placeholders = ["whsec_changemechangemechangemechangeme", `whsec_${"A".repeat(32)}`];
    // A random key holds a run of digits by chance: no placeholder for that.
    const lucky = "whsec_MfKQ9r8GKYqrTwjU0000LPZIo2LaLaSw"; // gitleaks:allow, made up for this test
    // The rule itself, since a fork may declare no vendor secret.
    const form = vendorSecret("standard-webhooks");
    expect(form.safeParse(issued).success).toBe(true);
    expect(form.safeParse(lucky).success).toBe(true);
    for (const malformed of [
      "",
      "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
      "whsec_not base64!",
      `whsec_${Buffer.alloc(16).toString("base64")}`,
      `whsec_${Buffer.alloc(65).toString("base64")}`,
    ])
      expect(form.safeParse(malformed).success).toBe(false);
    expect(productionSecretProblem("vendor", "A_VENDOR_SECRET", issued)).toBeNull();
    expect(productionSecretProblem("vendor", "A_VENDOR_SECRET", lucky)).toBeNull();
    for (const placeholder of placeholders)
      expect(productionSecretProblem("vendor", "A_VENDOR_SECRET", placeholder)).toBe(
        "A_VENDOR_SECRET is a placeholder: set the secret the vendor issued.",
      );
    // And each one the schema declares is held to it by parseEnv.
    for (const name of secretNames("vendor")) {
      expect(parseEnv({ ...prod, [name]: issued })[name]).toBe(issued);
      expect(() => parseEnv({ ...dev, [name]: "whsec_not base64!" })).toThrow(new RegExp(name));
      for (const placeholder of placeholders) {
        expect(parseEnv({ ...dev, [name]: placeholder })[name]).toBe(placeholder);
        expect(() => parseEnv({ ...prod, [name]: placeholder })).toThrow(
          new RegExp(`${name} is a placeholder`),
        );
      }
    }
  });

  it("reads the versioned secrets of a rotation, newest first", () => {
    // Better Auth would read `BETTER_AUTH_SECRETS` from the process past every check here,
    // so the configuration hands it this list instead.
    const OLDER = STRONG_SECRET.split("").reverse().join("");
    const env = parseEnv({ ...prod, BETTER_AUTH_SECRETS: `2:${STRONG_SECRET}, 1:${OLDER}` });
    expect(env.betterAuthSecrets).toEqual([
      { version: 2, value: STRONG_SECRET },
      { version: 1, value: OLDER },
    ]);
    expect(parseEnv(dev).betterAuthSecrets).toBeUndefined();
  });

  it("refuses a malformed list of versioned secrets", () => {
    for (const value of [
      STRONG_SECRET,
      `x:${STRONG_SECRET}`,
      `-1:${STRONG_SECRET}`,
      "2:",
      `2:${STRONG_SECRET},2:${STRONG_SECRET}`,
    ]) {
      expect(() => parseEnv({ ...dev, BETTER_AUTH_SECRETS: value }), value).toThrow(
        /BETTER_AUTH_SECRETS/,
      );
    }
  });

  it("holds every versioned secret to the production bar of BETTER_AUTH_SECRET", () => {
    expect(() =>
      parseEnv({ ...prod, BETTER_AUTH_SECRETS: `2:${STRONG_SECRET},1:${"a".repeat(40)}` }),
    ).toThrow(/BETTER_AUTH_SECRETS/);
    expect(() => parseEnv({ ...prod, BETTER_AUTH_SECRETS: `2:${dev.BETTER_AUTH_SECRET}` })).toThrow(
      /BETTER_AUTH_SECRETS/,
    );
  });

  it("refuses production without an email provider or with the example sender", () => {
    expect(() => parseEnv({ ...prod, RESEND_API_KEY: undefined })).toThrow(/RESEND_API_KEY/);
    expect(() => parseEnv({ ...prod, EMAIL_FROM: "App <noreply@example.com>" })).toThrow(
      /EMAIL_FROM/,
    );
  });

  it("refuses a share kept for auth as large as the whole sending budget", () => {
    expect(parseEnv(dev).RESEND_SENDS_PER_SECOND).toBe(10);
    expect(() =>
      parseEnv({ ...dev, RESEND_SENDS_PER_SECOND: "2", RESEND_AUTH_SENDS_PER_SECOND: "2" }),
    ).toThrow(/RESEND_AUTH_SENDS_PER_SECOND/);
  });

  it("refuses production when either analytics key is set without the person's deletion configured", () => {
    const erasure = { POSTHOG_PERSONAL_API_KEY: "phx_personal", POSTHOG_PROJECT_ID: "42" };
    // The web identifies people with its own key: the API must be able to forget them.
    expect(() => parseEnv({ ...prod, NEXT_PUBLIC_POSTHOG_KEY: "phc_web" })).toThrow(
      /POSTHOG_PERSONAL_API_KEY/,
    );
    expect(() => parseEnv({ ...prod, POSTHOG_KEY: "phc_api" })).toThrow(/POSTHOG_PERSONAL_API_KEY/);
    expect(() =>
      parseEnv({
        ...prod,
        NEXT_PUBLIC_POSTHOG_KEY: "phc_web",
        POSTHOG_PERSONAL_API_KEY: "phx_personal",
      }),
    ).toThrow(/POSTHOG_PROJECT_ID/);
    expect(() =>
      parseEnv({ ...prod, NEXT_PUBLIC_POSTHOG_KEY: "phc_web", ...erasure }),
    ).not.toThrow();
    // An unset Docker argument arrives empty: no key, nothing to forget.
    expect(() => parseEnv({ ...prod, NEXT_PUBLIC_POSTHOG_KEY: "" })).not.toThrow();
  });

  it("refuses non-https or localhost auth origins in production", () => {
    expect(() => parseEnv({ ...prod, BETTER_AUTH_URL: "http://app.example.com" })).toThrow(/https/);
    expect(() => parseEnv({ ...prod, BETTER_AUTH_URL: "https://localhost:3000" })).toThrow(/https/);
  });

  it("refuses a public https origin outside production, which would run without its guards", () => {
    // These checks hold in production alone, so a deployed origin under another
    // NODE_ENV would skip them.
    for (const NODE_ENV of ["development", "test"])
      expect(() =>
        parseEnv({ ...dev, NODE_ENV, BETTER_AUTH_URL: "https://app.example.com" }),
      ).toThrow(/NODE_ENV/);
    expect(parseEnv({ ...dev, BETTER_AUTH_URL: "https://localhost:3000" }).isProduction).toBe(
      false,
    );
  });

  it("refuses the test code with an origin a browser outside the machine reaches", () => {
    expect(() =>
      parseEnv({ ...dev, BETTER_AUTH_URL: "http://192.0.2.10:3000", AUTH_TEST_OTP: "123456" }),
    ).toThrow(/AUTH_TEST_OTP/);
    expect(
      parseEnv({ ...dev, BETTER_AUTH_URL: "http://127.0.0.1:3000", AUTH_TEST_OTP: "123456" })
        .AUTH_TEST_OTP,
    ).toBe("123456");
  });

  it("signs its emails with the product's name, whatever name EMAIL_FROM holds", () => {
    const from = (sender: string) => parseEnv({ ...prod, EMAIL_FROM: sender }).EMAIL_FROM;
    for (const sender of ["Old name <hello@myapp.io>", "<hello@myapp.io>", "hello@myapp.io"])
      expect(from(sender)).toBe(`${IDENTITY.name} <hello@myapp.io>`);
  });

  it("refuses the test OTP shortcut in production and lowercases admin emails", () => {
    expect(() => parseEnv({ ...prod, AUTH_TEST_OTP: "123456" })).toThrow(/AUTH_TEST_OTP/);
    expect(parseEnv({ ...dev, AUTH_TEST_OTP: "123456" }).AUTH_TEST_OTP).toBe("123456");
    expect(
      parseEnv({ ...dev, ADMIN_EMAILS: "Ops@Example.com, root@example.com" }).ADMIN_EMAILS,
    ).toEqual(["ops@example.com", "root@example.com"]);
  });
});

/**
 * The end-to-end suite runs the production build on a loopback-only stack. Its http origin
 * and fixed sign-in code are accepted only there, and the listeners bind loopback alone.
 */
/** `GET /api/v1/config` publishes a fixed sign-in code, which signs in anyone who reaches the listener. */
describe("a stack with a fixed sign-in code", () => {
  it("listens on the loopback alone", () => {
    expect(parseEnv({ ...dev, AUTH_TEST_OTP: "123456" }).listenHostname).toBe("127.0.0.1");
  });

  it("listens everywhere without one", () => {
    expect(parseEnv(dev).listenHostname).toBeUndefined();
  });
});

describe("a loopback-only stack", () => {
  const loopback = {
    ...prod,
    BETTER_AUTH_URL: "http://localhost:3100",
    AUTH_TEST_OTP: "123456",
    E2E_LOOPBACK_ONLY: "true",
  };

  it("accepts a loopback origin and the test code in production, and listens on loopback", () => {
    const env = parseEnv(loopback);
    expect(env.isProduction).toBe(true);
    expect(env.AUTH_TEST_OTP).toBe("123456");
    expect(env.listenHostname).toBe("127.0.0.1");
    expect(env.sessionCookieName.startsWith("__Secure-")).toBe(true);
    expect(parseEnv({ ...loopback, BETTER_AUTH_URL: "http://127.0.0.1:3100" }).isProduction).toBe(
      true,
    );
  });

  it("is refused for any origin but the loopback's", () => {
    expect(() => parseEnv({ ...loopback, BETTER_AUTH_URL: "https://app.example.com" })).toThrow(
      /loopback origin only/,
    );
    expect(() => parseEnv({ ...loopback, BETTER_AUTH_URL: "http://localhost.evil.test" })).toThrow(
      /loopback origin only/,
    );
  });

  it("keeps every other production check", () => {
    expect(() => parseEnv({ ...loopback, BETTER_AUTH_SECRET: "a".repeat(40) })).toThrow(/64\+/);
    expect(() => parseEnv({ ...loopback, RESEND_API_KEY: undefined })).toThrow(/RESEND_API_KEY/);
  });

  it("is off unless set to true: production then refuses both, and listens everywhere", () => {
    for (const E2E_LOOPBACK_ONLY of [undefined, "false"]) {
      expect(() => parseEnv({ ...loopback, E2E_LOOPBACK_ONLY })).toThrow(/AUTH_TEST_OTP/);
      expect(() => parseEnv({ ...loopback, E2E_LOOPBACK_ONLY })).toThrow(/https origin/);
    }
    expect(() => parseEnv({ ...loopback, E2E_LOOPBACK_ONLY: "1" })).toThrow(/E2E_LOOPBACK_ONLY/);
    expect(parseEnv(prod).listenHostname).toBeUndefined();
  });
});

describe("the session cookie's name", () => {
  it("is prefixed with the product's slug, never Better Auth's default", () => {
    expect(sessionCookiePrefix("Acme Billing")).toBe("acme-billing");
    // Another prefix would sign everyone out: the name may change, the slug does not.
    const prefix = IDENTITY.slug;
    expect(parseEnv(dev).sessionCookieName).toBe(`${prefix}.session_token`);
    expect(parseEnv(prod).sessionCookieName).toBe(`__Secure-${prefix}.session_token`);
  });

  it("keeps only the characters a cookie name allows", () => {
    expect(sessionCookiePrefix("  Écoles & Cie!  ")).toBe("ecoles-cie");
    expect(sessionCookiePrefix("Résa.pro 2")).toBe("resa-pro-2");
    expect(sessionCookiePrefix("日本")).toBe("app");
  });
});

describe("the review account's variables", () => {
  const CODE = "40913372615584093721946603287115";
  /** UTC, as the variable writes it. */
  const dayAhead = (days: number) =>
    new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const UNTIL = dayAhead(30);
  const review = {
    REVIEW_ACCOUNT_EMAIL: "Review@Store-Review.example",
    REVIEW_ACCOUNT_CODE: CODE,
    REVIEW_ACCOUNT_UNTIL: UNTIL,
  };

  it("opens a door for an address no one receives mail at, until its day", () => {
    expect(parseEnv({ ...prod, ...review }).reviewAccount).toEqual({
      email: "review@store-review.example",
      code: CODE,
      until: new Date(`${UNTIL}T00:00:00.000Z`),
    });
    expect(parseEnv(prod).reviewAccount).toBeNull();
    for (const email of ["r@review.test", "r@x.example", "r@example.com", "r@example.org"])
      expect(
        parseEnv({ ...prod, ...review, REVIEW_ACCOUNT_EMAIL: email }).reviewAccount?.email,
      ).toBe(email);
  });

  it("refuses an address someone could receive mail at", () => {
    for (const email of [
      "review@gmail.com",
      "review@example.co",
      "review@invalid.com",
      "review@x.invalid",
    ])
      expect(() => parseEnv({ ...prod, ...review, REVIEW_ACCOUNT_EMAIL: email })).toThrow(
        /REVIEW_ACCOUNT_EMAIL/,
      );
  });

  it("refuses a code too short, not of digits, or a placeholder", () => {
    for (const code of ["123456", `${CODE.slice(0, 31)}`, `${CODE.slice(0, 31)}a`, "0".repeat(32)])
      expect(() => parseEnv({ ...prod, ...review, REVIEW_ACCOUNT_CODE: code })).toThrow(
        /REVIEW_ACCOUNT_CODE/,
      );
  });

  it("refuses two variables of the three, and a day that is no day", () => {
    for (const name of Object.keys(review)) {
      const partial: Record<string, string> = { ...prod, ...review };
      delete partial[name];
      expect(() => parseEnv(partial)).toThrow(/REVIEW_ACCOUNT_/);
    }
    expect(() => parseEnv({ ...prod, ...review, REVIEW_ACCOUNT_UNTIL: "2027-02-30" })).toThrow(
      /REVIEW_ACCOUNT_UNTIL/,
    );
  });

  it(`refuses a day past LIMITS.reviewAccountDays ahead: the door is left open for a review, not for good`, () => {
    expect(
      parseEnv({ ...prod, ...review, REVIEW_ACCOUNT_UNTIL: dayAhead(LIMITS.reviewAccountDays - 1) })
        .reviewAccount,
    ).not.toBeNull();
    expect(() =>
      parseEnv({
        ...prod,
        ...review,
        REVIEW_ACCOUNT_UNTIL: dayAhead(LIMITS.reviewAccountDays + 2),
      }),
    ).toThrow(/REVIEW_ACCOUNT_UNTIL/);
  });
});

describe("a native build's minimum version", () => {
  const ios = {
    MOBILE_IOS_MINIMUM_VERSION: "2.0.0",
    MOBILE_IOS_STORE_URL: "https://apps.apple.com/app/id123456789",
  };

  it("reads each platform's minimum and its store's page, none by default", () => {
    expect(parseEnv(dev).mobileMinimums).toEqual({
      ios: { minimumVersion: null, storeUrl: null },
      android: { minimumVersion: null, storeUrl: null },
    });
    expect(parseEnv({ ...prod, ...ios }).mobileMinimums.ios).toEqual({
      minimumVersion: "2.0.0",
      storeUrl: "https://apps.apple.com/app/id123456789",
    });
  });

  it("refuses a minimum it cannot read, in every environment", () => {
    for (const version of ["2.0", "v2.0.0", "2.0.0-beta", ""])
      expect(() => parseEnv({ ...dev, ...ios, MOBILE_IOS_MINIMUM_VERSION: version })).toThrow(
        EnvError,
      );
  });

  it("refuses a minimum without its store's page, which a refused build is sent to", () => {
    expect(() => parseEnv({ ...dev, MOBILE_ANDROID_MINIMUM_VERSION: "3.1.0" })).toThrow(
      /MOBILE_ANDROID_STORE_URL/,
    );
  });

  it("refuses a store's page off https", () => {
    for (const url of ["http://play.google.com/store/apps/details?id=x", "market://details?id=x"])
      expect(() => parseEnv({ ...dev, ...ios, MOBILE_IOS_STORE_URL: url })).toThrow(EnvError);
  });
});
