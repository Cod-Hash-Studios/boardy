import "server-only";
import { allOrNone } from "@app/utils/env-group";
import { MINTED_SECRET_MIN_LENGTH, weakSecret } from "@app/utils/secrets";
import { SECOND } from "@app/utils/time";
import { z } from "zod";

// Parsed on first call, so `next build` needs no runtime values.
// `instrumentation.ts` calls it at boot, so a misconfigured deployment fails at once.
// Defaults apply only outside production.

const isProduction = process.env.NODE_ENV === "production";

const url = (fallback: string) => (isProduction ? z.url() : z.url().default(fallback));

// `NEXT_PUBLIC_APP_URL` is not here. Next inlines it at build time, so `next.config.ts` checks it.

/** A comma list of entries that each match `pattern`. Never empty. */
const list = (pattern: RegExp, message: string, normalize = (value: string) => value) =>
  z
    .string()
    .transform((value) => value.split(",").map((entry) => normalize(entry.trim())))
    .pipe(z.array(z.string().regex(pattern, message)).min(1));

const schema = z
  .object({
    /** The API's private network URL in production. */
    API_URL: url("http://localhost:3001"),
    /** The worker's private network URL. Only the metrics relay (`lib/metrics.ts`) reads it. */
    WORKER_URL: z.url().optional(),
    /**
     * The token the monitor reads `/internal/metrics` with, shared with the API and the worker.
     * Unset, the web serves no metrics. Production requires a strong secret.
     */
    MONITOR_TOKEN: z.string().min(MINTED_SECRET_MIN_LENGTH).optional(),
    /** The key the monitor reads `/internal/stats` with, shared with the API. Unset, no stats are relayed. */
    MONITOR_STATS_KEY: z.string().min(MINTED_SECRET_MIN_LENGTH).optional(),
    /**
     * How long the server keeps serving after `SIGTERM`, `/api/health` at 503, before Next's own
     * stop: past the edge's discovery of a stopped task (Traefik's Swarm provider polls every
     * 15 s). Plus 30 s of in-flight requests, it stays below the platform's stop grace.
     */
    SHUTDOWN_DRAIN_MS: z.coerce
      .number()
      .int()
      .min(0)
      .max(30 * SECOND)
      .default(20 * SECOND),
    /** The deployed commit, reported as the metrics' `version`. */
    RELEASE: z.string().trim().min(1).optional(),
    /** Where the analytics relay sends events. Only the end-to-end suite overrides it. */
    POSTHOG_HOST: z.url().default("https://eu.i.posthog.com"),
    /** The origins the app answered on before `NEXT_PUBLIC_APP_URL`: a page asked there is sent on. */
    FORMER_APP_ORIGINS: list(/^https:\/\/[a-z0-9.-]+$/, "an https origin: https://host").optional(),
    /**
     * The native app's URL scheme, used by the delete-account page to hand its token back.
     * It is read here, never from the URL, so a link cannot send a person to another app.
     */
    MOBILE_APP_SCHEME: z
      .string()
      .regex(/^[a-z][a-z0-9+.-]*$/, "a URL scheme: lowercase letters, digits, +, . or -")
      .optional(),
    /** iOS builds as `<team id>.<bundle id>`, for the apple-app-site-association file. */
    MOBILE_IOS_APP_IDS: list(
      /^[A-Z0-9]{10}\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/,
      "<team id>.<bundle id>: ten upper case letters or digits, a dot, a reversed domain",
    ).optional(),
    /** The Android application id, for `/.well-known/assetlinks.json`. */
    MOBILE_ANDROID_PACKAGE: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/, "an Android application id")
      .optional(),
    /** Signing certificate fingerprints, Play App Signing's first (Play Console, "App signing"). */
    MOBILE_ANDROID_CERT_SHA256: list(
      /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/,
      "a SHA-256 fingerprint: 32 bytes in hex, separated by colons",
      (value) => value.toUpperCase(),
    ).optional(),
  })
  .superRefine((value, context) => {
    // assetlinks.json needs the package and its certificates together.
    const problems: string[] = [];
    allOrNone(value, ["MOBILE_ANDROID_PACKAGE", "MOBILE_ANDROID_CERT_SHA256"], problems);
    for (const message of problems) context.addIssue({ code: "custom", message });
  });

export type ServerEnv = z.infer<typeof schema>;

/** Throws with every issue when `source` is invalid. */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = schema.safeParse({
    API_URL: source.API_URL,
    WORKER_URL: source.WORKER_URL,
    MONITOR_TOKEN: source.MONITOR_TOKEN,
    MONITOR_STATS_KEY: source.MONITOR_STATS_KEY,
    SHUTDOWN_DRAIN_MS: source.SHUTDOWN_DRAIN_MS,
    RELEASE: source.RELEASE,
    POSTHOG_HOST: source.POSTHOG_HOST,
    FORMER_APP_ORIGINS: source.FORMER_APP_ORIGINS,
    MOBILE_APP_SCHEME: source.MOBILE_APP_SCHEME,
    MOBILE_IOS_APP_IDS: source.MOBILE_IOS_APP_IDS,
    MOBILE_ANDROID_PACKAGE: source.MOBILE_ANDROID_PACKAGE,
    MOBILE_ANDROID_CERT_SHA256: source.MOBILE_ANDROID_CERT_SHA256,
  });
  const issues = result.success
    ? []
    : result.error.issues.map((i) => `  • ${i.path.join(".")}: ${i.message}`);
  if (source.NODE_ENV === "production")
    for (const name of ["MONITOR_TOKEN", "MONITOR_STATS_KEY"] as const) {
      const secret = result.data?.[name];
      if (secret !== undefined && weakSecret(secret))
        issues.push(
          `  • ${name}: must be 64+ random chars in production (openssl rand -base64 64).`,
        );
    }
  if (issues.length || !result.success)
    throw new Error(`Invalid web environment configuration:\n${issues.join("\n")}`);
  return result.data;
}

let cached: ServerEnv | null = null;

export function serverEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
