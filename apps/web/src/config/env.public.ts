import IDENTITY from "@app/types/identity";

// Next inlines `NEXT_PUBLIC_*` at build time, so each must be referenced literally.
// The fallbacks serve only outside production: `next.config.ts` refuses a production build without them.

/** A sample rate from 0 to 1, or `unset` when missing or out of range. */
export function sampleRateOf(value: string | undefined, unset = 1): number {
  const rate = value ? Number(value) : unset;
  return Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : unset;
}

export const publicEnv = {
  // No trailing slash, or appended paths would read `https://x.test//login`.
  appUrl: (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/+$/, ""),
  /** In every title and the manifest. */
  appName: IDENTITY.name,
  /** The error tracker. Without a DSN nothing is sent. */
  sentry: {
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN || undefined,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    // `RELEASE`, inlined by `next.config.ts`.
    release: process.env.NEXT_PUBLIC_RELEASE || undefined,
    sampleRate: sampleRateOf(process.env.NEXT_PUBLIC_SENTRY_SAMPLE_RATE),
    /** 0, the default, installs no tracing at all. */
    tracesSampleRate: sampleRateOf(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE, 0),
  },
  /** The PostHog project key. Without it nothing is collected and no consent is asked. */
  analytics: {
    key: process.env.NEXT_PUBLIC_POSTHOG_KEY || undefined,
  },
} as const;
