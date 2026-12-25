import { fetchWithin, readAtMost } from "@app/utils/outbound";
import {
  redactVendorEvent,
  serverTraceSampler,
  tracePropagationTargets,
  vendorDataCollection,
} from "@app/utils/redact";
import { SECOND } from "@app/utils/time";
import {
  captureException,
  createTransport,
  getActiveSpan,
  getClient,
  init,
  withScope,
} from "@sentry/nextjs";
import { publicEnv } from "@/config/env.public";

/**
 * The web's one importer of `@sentry/nextjs`. The code reports faults through `reportError()`,
 * and the SDK's default integrations report uncaught ones through the same redaction.
 * Off unless `NEXT_PUBLIC_SENTRY_DSN` was set at build. No personal data and no replay are sent.
 * The browser posts to our relay, never to the vendor, so the CSP keeps `connect-src 'self'`.
 */

/** Names no vendor, since blockers list vendor names. */
export const FAULT_RELAY_PATH = "/api/faults";

const SEND_TIMEOUT_MS = 10 * SECOND;
const ANSWER_BYTES = 16 * 1024;

type TransportOptions = Parameters<typeof createTransport>[0] & {
  url: string;
  headers?: Record<string, string>;
};

function boundedTransport(options: TransportOptions): ReturnType<typeof createTransport> {
  const { headers } = options;
  return createTransport(options, (request) =>
    fetchWithin(
      SEND_TIMEOUT_MS,
      options.url,
      { method: "POST", body: request.body as BodyInit, headers, cache: "no-store" },
      async (response) => {
        await readAtMost(ANSWER_BYTES)(response);
        return {
          statusCode: response.status,
          headers: {
            "x-sentry-rate-limits": response.headers.get("x-sentry-rate-limits"),
            "retry-after": response.headers.get("retry-after"),
          },
        };
      },
    ),
  );
}

/** The server's tracker sends trace headers to our API alone; the browser's, by Sentry's default, to its own origin. */
type TrackerSide = { side: "server"; apiUrl: string } | { side: "browser" };

/**
 * `null` while no DSN was built in. Tracing is off unless a rate was set.
 * With tracing on, the server continues the browser's trace id but decides alone whether to trace.
 */
export function trackerOptions(
  where: TrackerSide,
  settings: typeof publicEnv.sentry = publicEnv.sentry,
) {
  const { dsn, environment, release, sampleRate, tracesSampleRate } = settings;
  if (!dsn) return null;
  const tracing = !tracesSampleRate
    ? {}
    : where.side === "server"
      ? { tracesSampler: serverTraceSampler(tracesSampleRate) }
      : { tracesSampleRate };
  return {
    dsn,
    environment,
    ...(release ? { release } : {}),
    sampleRate,
    ...tracing,
    // Sentry attaches them to every outbound request, traced or not, when no target is set.
    ...(where.side === "server"
      ? { tracePropagationTargets: tracePropagationTargets(where.apiUrl) }
      : {}),
    dataCollection: vendorDataCollection(),
    // Spans need `beforeSendSpan`: Sentry 11 streams them past `beforeSendTransaction`.
    beforeSend: <T extends object>(event: T) => redactVendorEvent(event),
    beforeBreadcrumb: <T extends object>(breadcrumb: T) => redactVendorEvent(breadcrumb),
    beforeSendSpan: <T extends object>(span: T) => redactVendorEvent(span),
    transport: boundedTransport,
  };
}

/** Called from `register()` in `instrumentation.ts`, in the Node.js runtime. */
export function startServerTracker(apiUrl: string): void {
  const options = trackerOptions({ side: "server", apiUrl });
  if (options) init(options as Parameters<typeof init>[0]);
}

export function startBrowserTracker(): void {
  const options = trackerOptions({ side: "browser" });
  if (options) init({ ...options, tunnel: FAULT_RELAY_PATH } as Parameters<typeof init>[0]);
}

export type TrackerTags = Record<string, string | undefined>;

export function reportToTracker(message: string, error: unknown, tags: TrackerTags): void {
  if (!getClient()) return;
  withScope((scope) => {
    for (const [name, value] of Object.entries(tags))
      if (value !== undefined) scope.setTag(name, value);
    scope.setContext("report", { message });
    captureException(error);
  });
}

export function activeTraceId(): string | undefined {
  return getActiveSpan()?.spanContext().traceId;
}
