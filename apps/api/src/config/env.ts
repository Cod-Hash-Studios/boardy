import { LIMITS, registry } from "@app/types";
import IDENTITY from "@app/types/identity";
import { allOrNone } from "@app/utils/env-group";
import { weakSecret } from "@app/utils/secrets";
import { DAY, SECOND } from "@app/utils/time";
import { z } from "zod";
import { cdnLayer } from "../common/forwarded-for";
import { LOOPBACK_HOSTS } from "../db/ssl";
import { AI_ENV } from "../modules/ai/env";
import { AUDIT_ENV } from "../modules/audit/env";
import { AUTH_ENV } from "../modules/auth/env";
import { HOSTED_ENV } from "../modules/hosted/env";
import { NOTIFICATIONS_ENV } from "../modules/notifications/env";
import { SCREENS_ENV } from "../modules/screens/env";
import { STATS_ENV } from "../modules/stats/env";
import { STORAGE_ENV } from "../modules/storage/env";
import { emailRateProblem, productionEmailProblems } from "./email";
import { csvList } from "./lists";
import { describeMinimums, MOBILE_MINIMUM_FIELDS, mobileMinimumsOf } from "./mobile-minimums";
import { fcmAccountOf, webPushKeysAlone, webPushOf } from "./push";
import { isSecretOf, mintedSecret, productionSecretProblem, type SecretKind } from "./secrets";

/**
 * The API's validated environment, which fails fast at boot. Read `env`
 * rather than `process.env`.
 *
 * The browser reaches the API only through the web origin's `/api/*` proxy
 * (decision 0014), so `BETTER_AUTH_URL` is the web origin and no CORS is served.
 */

const DATABASE_SSL_MODES = ["disable", "require", "verify-full"] as const;

/** The address a loopback-only stack listens on. */
export const LOOPBACK_ADDRESS = "127.0.0.1";
const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

/** The platform's variables: the process, its logs and its observers, the database, the origins. */
const PLATFORM_ENV = {
  /** No default on purpose: every production invariant below depends on it. */
  NODE_ENV: z.enum(["development", "test", "production"]),
  /** Locally the shared root `.env` sets `API_PORT` instead, to avoid clashing with the web app. */
  PORT: z.coerce.number().int().positive().default(3001),
  /** The worker's health port: `PORT` in its own container, this beside the API locally. */
  WORKER_PORT: z.coerce.number().int().positive().default(3002),
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
  /** The token the monitor reads `/internal/metrics` with. Unset, the route is not served. */
  MONITOR_TOKEN: mintedSecret(),
  /** The deployed commit, the metrics' `version`. Unset, it reads `unknown`. */
  RELEASE: z.string().trim().min(1).optional(),
  /** Sentry's DSN. Unset, no fault is sent, as in every test suite. */
  SENTRY_DSN: z.url().optional(),
  /** The environment every log line and event carries, such as `staging`. Defaults to `NODE_ENV`. */
  SENTRY_ENVIRONMENT: z.string().trim().min(1).optional(),
  /** The share of errors sent, 0 to 1. An error loop spends the quota at this rate. */
  SENTRY_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(1),
  /** The share of requests traced, 0 to 1. The default 0 installs no tracing at all. */
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),
  /** PostHog's write-only project key. Unset, nothing is sent, as in every test suite. */
  POSTHOG_KEY: z.string().trim().min(1).optional(),
  /**
   * The web's analytics key, read here because a web that identifies people
   * needs an API that can forget them. Empty, as an unset Docker argument
   * arrives, reads as unset.
   */
  NEXT_PUBLIC_POSTHOG_KEY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  POSTHOG_HOST: z.url().default("https://eu.i.posthog.com"),
  /**
   * PostHog's private API, used to delete a deleted account's person. The key
   * needs `person:write` alone. Production refuses an analytics key without it.
   */
  POSTHOG_API_HOST: z.url().default("https://eu.posthog.com"),
  POSTHOG_PERSONAL_API_KEY: z.string().trim().min(1).optional(),
  POSTHOG_PROJECT_ID: z
    .string()
    .regex(/^\d{1,12}$/)
    .optional(),
  /**
   * How long the API keeps serving after `SIGTERM` with readiness at 503, so
   * the platform stops routing first. Plus 30 s of in-flight requests, it must
   * stay below the platform's stop grace.
   */
  SHUTDOWN_DRAIN_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(30 * SECOND)
    .default(5 * SECOND),
  DATABASE_URL: z.url(),
  /**
   * The schema owner's role, for the migrator and pg-boss's maintenance. `DATABASE_URL`
   * then names a role that cannot change the schema. Unset, one role does both, which
   * production refuses (`refuseSchemaPowers()`, `db/client.ts`).
   */
  DATABASE_MIGRATION_URL: z.url().optional(),
  /** Defaults to `disable` for localhost, `verify-full` otherwise. `require` only encrypts. */
  DATABASE_SSL: z.enum(DATABASE_SSL_MODES).optional(),
  /** PEM bundle of the provider CA when it is not publicly trusted. */
  DATABASE_CA_CERT: z.string().optional(),
  /** The name the server's certificate holds, when `DATABASE_URL` names another host. */
  DATABASE_TLS_SERVER_NAME: z.string().trim().min(1).optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  /** The worker's application pool, beside pg-boss's own (`db/process-pool.ts`). */
  WORKER_DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(2),
  /** The web app's public origin, through which the browser reaches `/api/auth/*`. */
  BETTER_AUTH_URL: z.url(),
  /**
   * The origins the web app answered on before `BETTER_AUTH_URL`, by comma. A browser is sent on to
   * the one of now (`apps/web/src/proxy.ts`); an installed app that knows only a former one goes on
   * there, and so does an agent whose connector names it.
   */
  FORMER_APP_ORIGINS: csvList,
  /**
   * The CDN in front of the edge, as addresses, CIDR ranges or `cloudflare`.
   * The client address is read one hop past it in `x-forwarded-for` (decision 0026).
   */
  TRUSTED_PROXIES: z
    .string()
    .default("")
    .transform((spec, ctx) => {
      try {
        return cdnLayer(spec);
      } catch (error) {
        ctx.addIssue({ code: "custom", message: (error as Error).message });
        return z.NEVER;
      }
    }),
  /**
   * The end-to-end suite's production stack, set by the Playwright config
   * only. The API listens on loopback alone, so production may accept an http
   * origin and `AUTH_TEST_OTP`. Deployed, a loopback listener fails its health
   * check and never serves, so the fixed code signs nobody in.
   */
  E2E_LOOPBACK_ONLY: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /** In bytes. Raise it per route for uploads. */
  BODY_LIMIT_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(64 * 1024),

  ...MOBILE_MINIMUM_FIELDS,
};

/** The platform's variables, then each module's `env.ts`. A name declared twice does not compile. */
export const schema = z.object(
  registry("API_ENV", {
    platform: PLATFORM_ENV,
    auth: AUTH_ENV,
    audit: AUDIT_ENV,
    stats: STATS_ENV,
    ai: AI_ENV,
    storage: STORAGE_ENV,
    notifications: NOTIFICATIONS_ENV,
    screens: SCREENS_ENV,
    hosted: HOSTED_ENV,
  }),
);

/** The variables declared `mintedSecret()` or `vendorSecret()`, each kind held to its rule. */
export function secretNames(kind: SecretKind): (keyof typeof schema.shape)[] {
  return (Object.keys(schema.shape) as (keyof typeof schema.shape)[]).filter((name) =>
    isSecretOf(kind, schema.shape[name]),
  );
}

export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvError";
  }
}

/**
 * Better Auth's cookie prefix, from the product's slug, which outlives a change
 * of its name: another prefix would sign everyone out (`My Product` gives
 * `my-product`). The default `better-auth` could clash with another app on the
 * same domain, whose cookie the browser might send first.
 */
export function sessionCookiePrefix(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "app";
}

/** Sign in with Apple on the web, or `null`. Only some of its variables set is a problem. */
function appleWebOf(
  parsed: {
    APPLE_WEB_CLIENT_ID?: string;
    APPLE_TEAM_ID?: string;
    APPLE_KEY_ID?: string;
    APPLE_PRIVATE_KEY?: string;
  },
  problems: string[],
): { clientId: string; teamId: string; keyId: string; privateKey: string } | null {
  const { APPLE_WEB_CLIENT_ID: clientId, APPLE_TEAM_ID: teamId, APPLE_KEY_ID: keyId } = parsed;
  const privateKey = parsed.APPLE_PRIVATE_KEY;
  if (clientId && teamId && keyId && privateKey) return { clientId, teamId, keyId, privateKey };
  if (clientId || teamId || keyId || privateKey)
    problems.push(
      "APPLE_WEB_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY are set together, or none.",
    );
  return null;
}

/** Validates `source` or throws an `EnvError` listing every problem. Tests call it directly. */
export function parseEnv(source: Record<string, string | undefined>) {
  const result = schema.safeParse({
    ...source,
    PORT: source.PORT ?? source.API_PORT,
    WORKER_PORT: source.WORKER_PORT ?? source.PORT,
  });
  if (!result.success) {
    const issues = result.error.issues.map((i) => `  • ${i.path.join(".")}: ${i.message}`);
    throw new EnvError(`Invalid environment configuration:\n${issues.join("\n")}`);
  }
  const parsed = result.data;
  const rates = emailRateProblem(parsed);
  if (rates) throw new EnvError(rates);
  const isProduction = parsed.NODE_ENV === "production";
  const loopbackOnly = parsed.E2E_LOOPBACK_ONLY;
  const problems: string[] = [];

  const authOrigin = new URL(parsed.BETTER_AUTH_URL).origin;
  for (const former of parsed.FORMER_APP_ORIGINS)
    if (URL.parse(former)?.origin !== former || (isProduction && !former.startsWith("https://")))
      problems.push(`FORMER_APP_ORIGINS: "${former}" is not an https origin (https://host).`);
  const googleEnabled = Boolean(parsed.GOOGLE_CLIENT_ID && parsed.GOOGLE_CLIENT_SECRET);
  const googleIdTokenEnabled = Boolean(
    parsed.GOOGLE_CLIENT_ID && (parsed.GOOGLE_IOS_CLIENT_ID || parsed.GOOGLE_ANDROID_CLIENT_ID),
  );
  const appleEnabled = parsed.APPLE_CLIENT_IDS.length > 0;
  const appleWeb = appleWebOf(parsed, problems);
  const githubEnabled = Boolean(parsed.GITHUB_CLIENT_ID && parsed.GITHUB_CLIENT_SECRET);
  const cookiePrefix = sessionCookiePrefix(IDENTITY.slug);

  if (isProduction) {
    if (weakSecret(parsed.BETTER_AUTH_SECRET)) {
      problems.push(
        "BETTER_AUTH_SECRET must be 64+ random chars in production (openssl rand -base64 64). Sessions are signed with it.",
      );
    }
    for (const { version, value } of parsed.BETTER_AUTH_SECRETS ?? []) {
      if (weakSecret(value)) {
        problems.push(
          `BETTER_AUTH_SECRETS version ${version} must be 64+ random chars in production (openssl rand -base64 64).`,
        );
      }
    }
    if (
      (parsed.POSTHOG_KEY || parsed.NEXT_PUBLIC_POSTHOG_KEY) &&
      !(parsed.POSTHOG_PERSONAL_API_KEY && parsed.POSTHOG_PROJECT_ID)
    ) {
      problems.push(
        "POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID are required in production once POSTHOG_KEY or NEXT_PUBLIC_POSTHOG_KEY is set: an account's deletion deletes its person at PostHog.",
      );
    }
    problems.push(...productionEmailProblems(parsed));
    if (loopbackOnly) {
      if (!LOOPBACK_HOSTS.has(new URL(authOrigin).hostname))
        problems.push(
          `E2E_LOOPBACK_ONLY serves a loopback origin only: BETTER_AUTH_URL is "${authOrigin}".`,
        );
    } else if (!parsed.BETTER_AUTH_URL.startsWith("https://") || authOrigin.includes("localhost")) {
      problems.push(
        `BETTER_AUTH_URL must be the public https origin in production (got "${authOrigin}").`,
      );
    }
    if (parsed.AUTH_TEST_OTP && !loopbackOnly)
      problems.push("AUTH_TEST_OTP must not be set in production.");
  }

  const loopbackOrigin = LOOPBACK_HOSTS.has(new URL(authOrigin).hostname);
  // A public origin is a deployment, and its guards hold in production alone.
  if (!isProduction && parsed.BETTER_AUTH_URL.startsWith("https://") && !loopbackOrigin)
    problems.push(
      `BETTER_AUTH_URL "${authOrigin}" is a public origin: it runs with NODE_ENV=production (got "${parsed.NODE_ENV}").`,
    );
  const review = allOrNone(
    parsed,
    ["REVIEW_ACCOUNT_EMAIL", "REVIEW_ACCOUNT_CODE", "REVIEW_ACCOUNT_UNTIL"],
    problems,
  )
    ? {
        email: parsed.REVIEW_ACCOUNT_EMAIL,
        code: parsed.REVIEW_ACCOUNT_CODE,
        until: new Date(`${parsed.REVIEW_ACCOUNT_UNTIL}T00:00:00.000Z`),
      }
    : null;
  if (review && review.until.getTime() > Date.now() + LIMITS.reviewAccountDays * DAY)
    problems.push(
      `REVIEW_ACCOUNT_UNTIL is past ${LIMITS.reviewAccountDays} days ahead (LIMITS.reviewAccountDays): the door is opened for a review, then shut`,
    );

  // A fixed sign-in code signs in whoever reaches the origin.
  if (parsed.AUTH_TEST_OTP && !loopbackOrigin)
    problems.push(
      `AUTH_TEST_OTP signs in anyone who reaches "${authOrigin}": it is set with a loopback BETTER_AUTH_URL alone.`,
    );

  const fcm = fcmAccountOf(parsed, problems);
  const webPush = webPushOf(parsed, fcm, problems);
  const storage = allOrNone(
    parsed,
    ["STORAGE_ENDPOINT", "STORAGE_BUCKET", "STORAGE_ACCESS_KEY_ID", "STORAGE_SECRET_ACCESS_KEY"],
    problems,
  )
    ? {
        endpoint: parsed.STORAGE_ENDPOINT,
        bucket: parsed.STORAGE_BUCKET,
        accessKeyId: parsed.STORAGE_ACCESS_KEY_ID,
        secretAccessKey: parsed.STORAGE_SECRET_ACCESS_KEY,
        region: parsed.STORAGE_REGION,
      }
    : null;
  const runner = allOrNone(parsed, ["RUNNER_URL", "RUNNER_TOKEN"], problems)
    ? { url: new URL(parsed.RUNNER_URL).origin, token: parsed.RUNNER_TOKEN }
    : null;
  if (isProduction && !loopbackOnly) {
    if (storage && !storage.endpoint.startsWith("https://"))
      problems.push(`STORAGE_ENDPOINT must be https in production (got "${storage.endpoint}").`);
    for (const kind of ["minted", "vendor"] as const)
      for (const name of secretNames(kind)) {
        const problem = productionSecretProblem(kind, name, parsed[name]);
        if (problem) problems.push(problem);
      }
  }

  const mobileMinimums = mobileMinimumsOf(parsed, problems);
  if (problems.length > 0) {
    throw new EnvError(`Refusing to start:\n${problems.map((p) => `  • ${p}`).join("\n")}`);
  }

  return {
    ...parsed,
    isProduction,
    /** The `env` of every log line and error event, one value so both are searched alike. */
    deployment: parsed.SENTRY_ENVIRONMENT ?? parsed.NODE_ENV,
    /** The web app's origin: every link and address the API writes. */
    authOrigin,
    /** The origins a browser calls from, trusted by the CSRF guard, Better Auth and the screens. */
    appOrigins: [authOrigin, ...parsed.FORMER_APP_ORIGINS],
    googleEnabled,
    /** Google sign-in by a phone's ID token: needs the web client and a native one. */
    googleIdTokenEnabled,
    appleEnabled,
    /** Sign in with Apple on the web, or `null`. */
    appleWeb,
    githubEnabled,
    storage,
    /** The service that runs a person's own agent, or `null`: none is hosted here. */
    runner,
    mobileMinimums,
    /** FCM's service account, or `null` when push is off. */
    fcm,
    /** The web's Firebase app, public, or `null`: no web push (`GET /api/v1/config`). */
    webPush,
    /** The web's keys set without a service account: web push is off, with a warning at boot. */
    webPushKeysAlone: webPushKeysAlone(parsed, fcm),
    /** Where a vendor calls back a long run. `null` without a secret or on loopback, so runs poll. */
    aiCallbackOrigin:
      parsed.AI_WEBHOOK_SECRET && !LOOPBACK_HOSTS.has(new URL(authOrigin).hostname)
        ? authOrigin
        : null,
    migrationUrl: parsed.DATABASE_MIGRATION_URL ?? parsed.DATABASE_URL,
    /** The fixed code is published by `GET /api/v1/config` and signs in anyone who reaches the listener. */
    listenHostname: loopbackOnly || parsed.AUTH_TEST_OTP ? LOOPBACK_ADDRESS : undefined,
    betterAuthSecrets: parsed.BETTER_AUTH_SECRETS,
    /** The app stores' review account, which shuts at the start of `until`, UTC. */
    reviewAccount: review,
    /** The product's name (`@app/types/identity`), in emails. */
    appName: IDENTITY.name,
    sessionCookiePrefix: cookiePrefix,
    /** Better Auth adds `__Secure-` in production, where it sets secure cookies. */
    sessionCookieName: `${isProduction ? "__Secure-" : ""}${cookiePrefix}.session_token`,
  };
}

export type Env = ReturnType<typeof parseEnv>;

function loadEnv(): Env {
  try {
    const parsed = parseEnv(process.env);
    if (parsed.isProduction && !parsed.googleEnabled) {
      console.warn(
        "⚠️  GOOGLE_CLIENT_ID/SECRET not set — Google OAuth is disabled. Email OTP still works.",
      );
    }
    const minimums = describeMinimums(parsed.mobileMinimums);
    if (minimums && parsed.NODE_ENV !== "test") console.info(minimums);
    return parsed;
  } catch (error) {
    console.error(`\n❌ ${(error as Error).message}\n`);
    process.exit(1);
  }
}

export const env = loadEnv();
