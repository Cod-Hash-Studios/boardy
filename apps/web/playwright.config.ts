import { generateKeyPairSync } from "node:crypto";
import { standInStorageEnv } from "@app/tooling/storage-stand-in-env";
import { CONSENT_COOKIE_IN_PRODUCTION, CONSENT_VERSION } from "@app/types";
import { consentCookieValue } from "@app/utils/consent";
import { defineConfig, devices } from "@playwright/test";
import { e2eDatabaseUrl } from "./e2e/database-url";

/**
 * End-to-end tests against the production builds of the API and the web app,
 * on a database of the suite's own. The API runs with `NODE_ENV=production`,
 * so its cookies, logger and bundle are the deployed ones. It accepts the
 * fixed AUTH_TEST_OTP only because the stack is loopback-only (`E2E_LOOPBACK_ONLY`).
 *
 *   bun run test:e2e            # from the repo root, with Postgres up
 */

// `scripts/test-e2e.ts` picks ports of the suite's own: `webServer` refuses
// to start when something already answers on its URL.
function requirePort(
  name:
    | "E2E_WEB_PORT"
    | "E2E_API_PORT"
    | "E2E_RESEND_PORT"
    | "E2E_SCREENS_PORT"
    | "E2E_STORAGE_PORT"
    | "E2E_WORKER_PORT",
): number {
  const port = Number(process.env[name]);
  if (!Number.isInteger(port) || port <= 0)
    throw new Error(`${name} is not set; run the suite through \`bun run test:e2e\``);
  return port;
}

// Drawn by `scripts/test-e2e.ts` for the run, never read from a developer's `.env`.
function requireRunValue(
  name:
    | "E2E_AUTH_SECRET"
    | "E2E_MONITOR_TOKEN"
    | "E2E_MONITOR_STATS_KEY"
    | "AUTH_TEST_OTP"
    | "E2E_APP_URL"
    | "E2E_POSTHOG_HOST",
): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; run the suite through \`bun run test:e2e\``);
  return value;
}

const WEB_PORT = requirePort("E2E_WEB_PORT");
const API_PORT = requirePort("E2E_API_PORT");
const RESEND_PORT = requirePort("E2E_RESEND_PORT");
/** The screens' own origin, which the API serves on a port of its own, and the object store's stand-in. */
const SCREENS_PORT = requirePort("E2E_SCREENS_PORT");
const STORAGE_PORT = requirePort("E2E_STORAGE_PORT");
const WORKER_PORT = requirePort("E2E_WORKER_PORT");
const WEB_URL = `http://localhost:${WEB_PORT}`;
// The `NEXT_PUBLIC_APP_URL` the web build inlined, whatever port serves it.
const APP_URL = requireRunValue("E2E_APP_URL");
const KEEP_ALIVE_MS = 120_000;
// The loopback-only API listens on `LOOPBACK_ADDRESS`.
const API_URL = `http://127.0.0.1:${API_PORT}`;
const RESEND_URL = `http://127.0.0.1:${RESEND_PORT}`;

// The servers inherit only these, so a developer's shell or `.env` cannot
// change what the suite tests. Every other value is set below.
const INHERITED: ReadonlySet<string> = new Set([
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "DATABASE_SSL",
  "DATABASE_CA_CERT",
  "DATABASE_TLS_SERVER_NAME",
  "NEXT_TELEMETRY_DISABLED",
]);

// Playwright spawns with `{ ...process.env, ...env }`, so omitting a variable
// does not remove it. Setting it to `undefined` does: `spawn` drops it.
function inheritedOnly(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.keys(process.env).map((name) => [
      name,
      INHERITED.has(name) ? process.env[name] : undefined,
    ]),
  );
}

const sharedEnv: Record<string, string | undefined> = {
  ...inheritedOnly(),
  NODE_ENV: "production",
  WEB_PORT: String(WEB_PORT),
  API_PORT: String(API_PORT),
  NEXT_PUBLIC_APP_URL: APP_URL,
  API_URL,
  BETTER_AUTH_URL: WEB_URL,
  DATABASE_URL: e2eDatabaseUrl(),
  MONITOR_TOKEN: requireRunValue("E2E_MONITOR_TOKEN"),
  MONITOR_STATS_KEY: requireRunValue("E2E_MONITOR_STATS_KEY"),
  // A stand-in of PostHog (`e2e/analytics.spec.ts`).
  POSTHOG_HOST: requireRunValue("E2E_POSTHOG_HOST"),
};

// `pushManager.subscribe()` accepts only an uncompressed base64url P-256
// public key. The private half is dropped: the suite never sends a push.
function drawVapidKey(): string {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  return Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x ?? "", "base64url"),
    Buffer.from(jwk.y ?? "", "base64url"),
  ]).toString("base64url");
}

// The production configuration a deployment has, except an http origin and a
// fixed sign-in code. A test that needs an operator promotes its own account.
const apiEnv = {
  ...sharedEnv,
  PORT: String(API_PORT),
  E2E_LOOPBACK_ONLY: "true",
  ...standInStorageEnv(STORAGE_PORT),
  SCREENS_ORIGIN: `http://localhost:${SCREENS_PORT}`,
  SCREENS_PORT: String(SCREENS_PORT),
  BETTER_AUTH_SECRET: requireRunValue("E2E_AUTH_SECRET"),
  AUTH_TEST_OTP: requireRunValue("AUTH_TEST_OTP"),
  RESEND_API_KEY: "re_e2e_stand_in",
  RESEND_BASE_URL: RESEND_URL,
  EMAIL_FROM: "App <noreply@e2e.test>",
  ADMIN_EMAILS: "",
  BOUNDS_PHONE: "+41 00 000 00 00",
  // Made-up web push values so the CSP names Firebase's hosts. The web keys
  // are read only beside a service account. No worker runs, so FCM is never called.
  FCM_PROJECT_ID: "e2e-push",
  FCM_CLIENT_EMAIL: "push@e2e-push.iam.test",
  FCM_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ format: "pem", type: "pkcs8" })
    .toString(),
  FCM_WEB_API_KEY: "e2e-web-api-key",
  FCM_WEB_PROJECT_ID: "e2e-push",
  FCM_WEB_MESSAGING_SENDER_ID: "1234567890",
  FCM_WEB_APP_ID: "1:1234567890:web:e2e",
  FCM_WEB_VAPID_KEY: drawVapidKey(),
};

/**
 * Chrome, or Firefox when asked for by name with the files to play in it (`scripts/ci/tests.sh`): a whole
 * second run would double the wait. Never Safari's engine, which keeps no `Secure` cookie on
 * http://localhost: no one could sign in.
 */
const FIREFOX = process.env.E2E_BROWSER === "firefox";

const ONE_PORT_SPECS = /(?:analytics|fault-relay)\.spec\.ts$/;

export default defineConfig({
  testDir: "./e2e",
  // Every test owns its accounts and client address (`e2e/fixtures.ts`).
  fullyParallel: true,
  // A `.only` left in a spec would pass the suite on a subset.
  forbidOnly: true,
  // A pass on the retry is reported as a flake. `--repeat-each` runs get `--retries=0`.
  retries: 1,
  // One web server and one API serve every worker: past a handful the suite
  // measures their queue rather than the product.
  workers: Math.min(4, Number(process.env.E2E_WORKERS) || 4),
  reporter: "list",
  use: {
    baseURL: WEB_URL,
    // Consent is refused up front so no banner covers a click.
    // `e2e/analytics.spec.ts` starts from no consent.
    storageState: {
      cookies: [
        {
          // A `__Host-` cookie must be `Secure`, `Path=/` and host-only.
          // Chromium keeps a `Secure` cookie on http://localhost.
          name: CONSENT_COOKIE_IN_PRODUCTION,
          value: consentCookieValue({
            choice: "denied",
            version: CONSENT_VERSION,
            decidedAt: Date.now(),
          }),
          domain: new URL(WEB_URL).hostname,
          path: "/",
          expires: -1,
          httpOnly: false,
          secure: true,
          sameSite: "Lax",
        },
      ],
      origins: [],
    },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: FIREFOX ? "firefox" : "chromium",
      use: {
        ...devices[FIREFOX ? "Desktop Firefox" : "Desktop Chrome"],
        // Firefox has no permission to grant for its clipboard: a preference opens it.
        ...(FIREFOX && {
          launchOptions: { firefoxUserPrefs: { "dom.events.testing.asyncClipboard": true } },
        }),
      },
      testIgnore: ONE_PORT_SPECS,
    },
    // These specs' stand-ins listen on one fixed port, so they get one worker.
    // A serial group is not enough: `--repeat-each` spreads repeats across workers.
    {
      name: "stand-ins",
      use: { ...devices["Desktop Chrome"] },
      testMatch: ONE_PORT_SPECS,
      workers: 1,
    },
  ],
  webServer: [
    {
      command: "bun e2e/resend-stand-in.ts",
      cwd: ".",
      url: `${RESEND_URL}/health`,
      reuseExistingServer: false,
      env: { ...inheritedOnly(), E2E_RESEND_PORT: String(RESEND_PORT) },
      timeout: 30_000,
    },
    {
      // The image's command: it applies the migrations, then starts the server.
      command: "bun dist/start.js",
      cwd: "../api",
      url: `${API_URL}/health`,
      reuseExistingServer: false,
      env: apiEnv,
      timeout: 60_000,
    },
    {
      // The jobs' worker, after the API, which migrates: it draws the screens' images and their
      // exports with the local Chromium, so an export's readiness is the real job's.
      command: "bun dist/jobs/start.js",
      cwd: "../api",
      url: `http://127.0.0.1:${WORKER_PORT}/health`,
      reuseExistingServer: false,
      env: { ...apiEnv, WORKER_PORT: String(WORKER_PORT) },
      timeout: 60_000,
    },
    {
      command: "node .next/standalone/apps/web/server.js",
      cwd: ".",
      url: WEB_URL,
      reuseExistingServer: false,
      // Node drops an idle connection after 5 seconds, and a reused one then
      // fails with ECONNRESET. The standalone server reads `KEEP_ALIVE_TIMEOUT`.
      // On the loopback alone, by name, as the preview and `bun dev` listen while a fixed sign-in
      // code is set: on 127.0.0.1 Next proxies next-intl's rewrite of a localized pathname as an
      // external one, a redirect to itself.
      env: {
        ...sharedEnv,
        HOSTNAME: "localhost",
        PORT: String(WEB_PORT),
        KEEP_ALIVE_TIMEOUT: String(KEEP_ALIVE_MS),
      },
      timeout: 60_000,
    },
  ],
});
