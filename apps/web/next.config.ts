import { LOCALES } from "@app/types";
import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { resolve } from "path";
import { DESKTOP_REDIRECTS } from "./src/config/desktop-release";
import { FRENCH_REDIRECTS } from "./src/config/french-addresses";
import { IMAGE_REMOTE_PATTERNS } from "./src/config/image-hosts";
import { HTTPS_ONLY, securityHeaders } from "./src/config/security-headers";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const isProduction = process.env.NODE_ENV === "production";

// Inlined at build time: without it, metadata and canonical URLs say localhost.
// `!` because an unset Docker `ARG` arrives as "".
if (isProduction && !process.env.NEXT_PUBLIC_APP_URL) {
  throw new Error("NEXT_PUBLIC_APP_URL must be set for a production build.");
}

// A rate outside 0 to 1 would silently fall back to its default.
for (const name of ["NEXT_PUBLIC_SENTRY_SAMPLE_RATE", "NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE"]) {
  const rate = process.env[name];
  if (rate && !(Number(rate) >= 0 && Number(rate) <= 1)) {
    throw new Error(`${name} must be between 0 and 1 (got "${rate}").`);
  }
}

// The mailed deletion page holds a token in its fragment, so no referrer or
// cache may keep it. Listed after the site rules to override `Referrer-Policy`.
// `no-store` is defence in depth: Next.js may set its own `Cache-Control`.
const APP_HANDOFF_PAGES = LOCALES.map((locale) => `/${locale}/app/delete-account`);
const APP_HANDOFF_HEADERS = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "no-store" },
];

// A page's images go under `public/images/`. A file drawn anew takes a new name: under its old one,
// Cloudflare and the browsers serve the former drawing for a day.
const PUBLIC_ASSETS = ["/boardy.svg", "/images/:path*", "/fonts/:path*"];

// Without `NEXT_BUILD_CPUS`, workers follow free memory rather than CPUs,
// since Next would start 31 workers on a 32-thread machine.
const BUILD_CPUS = Number(process.env.NEXT_BUILD_CPUS) || undefined;

const nextConfig: NextConfig = {
  experimental: BUILD_CPUS ? { cpus: BUILD_CPUS } : { memoryBasedWorkersCount: true },
  // Off: it advertises the framework, and nothing reads it.
  poweredByHeader: false,
  // Off: `next dev` would otherwise write agent instruction files here.
  agentRules: false,
  output: "standalone",
  // Memoizes components and hooks, as on mobile, so a screen writes no `useMemo` or `useCallback`
  // for speed alone.
  reactCompiler: true,
  // The CSP allows the same hosts.
  images: { remotePatterns: IMAGE_REMOTE_PATTERNS },
  transpilePackages: ["@app/types", "@app/data", "@app/utils", "@app/canvas"],
  // The deployed commit, used as the error tracker's release.
  env: { NEXT_PUBLIC_RELEASE: process.env.RELEASE ?? "" },
  turbopack: {
    root: resolve(__dirname, "../.."),
  },
  redirects: async () => [...DESKTOP_REDIRECTS, ...FRENCH_REDIRECTS],
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders(HTTPS_ONLY) },
      // Files in `public/` have no hash in their name, so never `immutable`.
      ...PUBLIC_ASSETS.map((source) => ({
        source,
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
      })),
      ...APP_HANDOFF_PAGES.map((source) => ({ source, headers: APP_HANDOFF_HEADERS })),
    ];
  },
};

// Uploads source maps when `SENTRY_AUTH_TOKEN` is set, then deletes them so
// none is served. Sentry's instrumentation and tunnel stay off: the server
// reports through `instrumentation.ts`, the browser through `/api/faults`.
const withSourceMapsUploaded = (config: NextConfig): NextConfig =>
  process.env.SENTRY_AUTH_TOKEN
    ? withSentryConfig(config, {
        authToken: process.env.SENTRY_AUTH_TOKEN,
        ...(process.env.RELEASE ? { release: { name: process.env.RELEASE } } : {}),
        sourcemaps: { deleteSourcemapsAfterUpload: true },
        buildTimeInstrumentation: false,
        telemetry: false,
        silent: true,
      })
    : config;

export default withSourceMapsUploaded(withNextIntl(nextConfig));
