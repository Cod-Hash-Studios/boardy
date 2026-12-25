import {
  redactVendorEvent,
  serverTraceSampler,
  tracePropagationTargets,
  vendorDataCollection,
} from "@app/utils/redact";
import { SECOND } from "@app/utils/time";
import {
  BunClient,
  type BunOptions,
  captureException,
  createTransport,
  dedupeIntegration,
  defaultStackParser,
  eventFiltersIntegration,
  flush,
  getActiveSpan,
  getClient,
  init,
  linkedErrorsIntegration,
  requestDataIntegration,
  withScope,
} from "@sentry/bun";
import { sentry } from "@sentry/hono/bun";
import type { Env, Hono, MiddlewareHandler } from "hono";
import { fetchWithin, readAtMost } from "../../common/outbound";
import { outsideTransactionScope } from "../../common/transaction-scope";
import { env } from "../../config/env";

/**
 * The one importer of Sentry's SDKs in the API, off unless `SENTRY_DSN` is set. Only
 * `reportError()` (`common/observability.ts`) captures a fault.
 *
 * Every event, span and breadcrumb passes `redactVendorEvent()`, so no request query, cookie, body,
 * header, address or credential leaves.
 */

export interface TrackerSettings {
  dsn: string;
  environment: string;
  release?: string;
  /** 0 to 1. */
  sampleRate: number;
  /** 0 to 1. 0 or absent turns tracing off. */
  tracesSampleRate?: number;
}

/** The SDK drops an envelope past this. */
const SEND_TIMEOUT_MS = 10 * SECOND;
/** Sentry answers an envelope with its id, far below this. */
const ANSWER_BYTES = 16 * 1024;

/** `installCrashReporting()` (`common/observability.ts`) reports these, so the SDK's would report each crash twice. */
const REPORTED_BY_US = new Set(["OnUncaughtException", "OnUnhandledRejection"]);

type TransportOptions = Parameters<typeof createTransport>[0] & {
  url: string;
  headers?: Record<string, string>;
};

/** Sent outside any transaction's scope, so a fault reported inside a transaction still leaves. */
function boundedTransport(options: TransportOptions): ReturnType<typeof createTransport> {
  const { headers } = options;
  return createTransport(options, (request) =>
    outsideTransactionScope(() =>
      fetchWithin(
        SEND_TIMEOUT_MS,
        options.url,
        { method: "POST", body: request.body as BodyInit, headers },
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
    ),
  );
}

/** The same for the API, the worker and a test's client. */
export function trackerOptions(settings: TrackerSettings): BunOptions {
  return {
    dsn: settings.dsn,
    environment: settings.environment,
    ...(settings.release ? { release: settings.release } : {}),
    sampleRate: settings.sampleRate,
    // Unset at rate 0, so no span is made. A caller's trace decides nothing (`serverTraceSampler()`).
    ...(settings.tracesSampleRate
      ? { tracesSampler: serverTraceSampler(settings.tracesSampleRate) }
      : {}),
    // The API calls none of its own services: every outbound host is a vendor's.
    tracePropagationTargets: tracePropagationTargets(),
    // Sentry 11's `sendDefaultPii: false`.
    dataCollection: vendorDataCollection(),
    beforeSend: (event) => redactVendorEvent(event),
    // Sentry 11 streams spans by default, which `beforeSendTransaction` never sees.
    beforeSendSpan: (span) => redactVendorEvent(span),
    beforeBreadcrumb: (breadcrumb) => redactVendorEvent(breadcrumb),
    transport: boundedTransport,
    integrations: (defaults) => defaults.filter(({ name }) => !REPORTED_BY_US.has(name)),
  };
}

/**
 * Set on no scope, so a test's client catches nothing else in the process. Its integrations patch
 * nothing global, unlike those `init()` installs for the process's lifetime.
 */
export function trackerClient(settings: TrackerSettings): BunClient {
  const client = new BunClient({
    ...trackerOptions(settings),
    stackParser: defaultStackParser,
    transport: boundedTransport,
    integrations: [
      eventFiltersIntegration(),
      linkedErrorsIntegration(),
      dedupeIntegration(),
      requestDataIntegration(),
    ],
  });
  client.init();
  return client;
}

function deployedSettings(): TrackerSettings | null {
  if (!env.SENTRY_DSN) return null;
  return {
    dsn: env.SENTRY_DSN,
    environment: env.deployment,
    release: env.RELEASE,
    sampleRate: env.SENTRY_SAMPLE_RATE,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
  };
}

/** A log line carries it as `traceId` (`common/log-context.ts`), linking lines and traces. */
export function activeTraceId(): string | undefined {
  return getActiveSpan()?.spanContext().traceId;
}

/**
 * Starts the process's client and gives each request its scope. It captures nothing itself, since
 * the error handler reports through `reportError()`. `null` while `SENTRY_DSN` is unset.
 */
export function trackRequests<E extends Env>(app: Hono<E>): MiddlewareHandler | null {
  const settings = deployedSettings();
  if (!settings) return null;
  return sentry(app, { ...trackerOptions(settings), shouldHandleError: () => false });
}

/** The worker's client, which serves no route. */
export function startTracker(): void {
  const settings = deployedSettings();
  if (settings) init(trackerOptions(settings));
}

/** Searchable tags, never free text. */
export type TrackerTags = Record<string, string | number | boolean | undefined>;

/** Sends nothing when the current scope holds no client. */
export function reportToTracker(
  message: string,
  error: Error,
  tags: TrackerTags,
  fatal: boolean,
): void {
  if (!getClient()) return;
  withScope((scope) => {
    scope.setLevel(fatal ? "fatal" : "error");
    for (const [name, value] of Object.entries(tags))
      if (value !== undefined) scope.setTag(name, value);
    scope.setContext("report", { message });
    captureException(error);
  });
}

/** Called before a process exits. */
export async function flushTracker(timeoutMs: number): Promise<void> {
  if (getClient()) await flush(timeoutMs);
}
