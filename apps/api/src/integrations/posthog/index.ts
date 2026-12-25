import type { AnalyticsEventOf, AnalyticsProperties } from "@app/types";
import { SECOND } from "@app/utils/time";
import { PostHog } from "posthog-node";
import { fetchWithin, readAtMost } from "../../common/outbound";
import { refuseInsideTransaction } from "../../common/transaction-scope";
import { env } from "../../config/env";

/**
 * The one importer of `posthog-node` in the API. Off unless `POSTHOG_KEY` is set.
 *
 * - `track()` is refused inside a transaction, so a rolled-back write sends nothing.
 * - An event names the person by user id only with the consent cookie. Without it, it names only
 *   the organization.
 * - It sends no address: PostHog sees the API's, and GeoIP is off.
 */

export interface AnalyticsSettings {
  /** Unset, the API sends no event. */
  key?: string;
  host?: string;
  /** PostHog's private API, used for a person's deletion. */
  apiHost: string;
  personalApiKey?: string;
  projectId?: string;
  /** A test sends each event at once. */
  flushAt?: number;
}

const SEND_TIMEOUT_MS = 10 * SECOND;
/** PostHog answers a batch with `{"status":1}`, a deletion with its counts. */
const ANSWER_BYTES = 16 * 1024;

type Fetch = NonNullable<ConstructorParameters<typeof PostHog>[1]>["fetch"];

const boundedFetch: Fetch = (url, options) =>
  fetchWithin(
    SEND_TIMEOUT_MS,
    url,
    {
      method: options.method,
      headers: options.headers,
      body: options.body as BodyInit | undefined,
      redirect: "manual",
    },
    async (response) => {
      const text = await (await readAtMost(ANSWER_BYTES)(response)).text();
      return {
        status: response.status,
        text: async () => text,
        json: async () => JSON.parse(text) as unknown,
        headers: response.headers,
      };
    },
  );

let settings: AnalyticsSettings | null = null;
let client: PostHog | null = null;
let deployedRead = false;

function deployedSettings(): AnalyticsSettings | null {
  if (!env.POSTHOG_KEY && !(env.POSTHOG_PERSONAL_API_KEY && env.POSTHOG_PROJECT_ID)) return null;
  return {
    key: env.POSTHOG_KEY,
    host: env.POSTHOG_HOST,
    apiHost: env.POSTHOG_API_HOST,
    personalApiKey: env.POSTHOG_PERSONAL_API_KEY,
    projectId: env.POSTHOG_PROJECT_ID,
  };
}

/** Replaces the process's client. A test points it at a stand-in (`startPeer()`). */
export function startAnalytics(next: AnalyticsSettings | null): void {
  deployedRead = true;
  settings = next;
  client = next?.key
    ? new PostHog(next.key, {
        host: next.host ?? env.POSTHOG_HOST,
        fetch: boundedFetch,
        flushAt: next.flushAt ?? 20,
        flushInterval: 10 * SECOND,
        disableGeoip: true,
        disableCompression: true,
        featureFlagsPollingInterval: null,
        enableExceptionAutocapture: false,
      })
    : null;
}

function current(): PostHog | null {
  if (!deployedRead) startAnalytics(deployedSettings());
  return client;
}

export interface EventSubject {
  userId: string;
  organizationId: string;
  consentedToAnalytics: boolean;
}

/** Refused inside an open transaction: hand it to `afterCommit()`. */
export function track<E extends AnalyticsEventOf<"api">>(
  event: E,
  properties: AnalyticsProperties<E>,
  subject: EventSubject,
): void {
  refuseInsideTransaction("an analytics event");
  const posthog = current();
  if (!posthog) return;
  posthog.capture({
    ...(subject.consentedToAnalytics ? { distinctId: subject.userId } : {}),
    event,
    properties: {
      ...properties,
      ...(subject.consentedToAnalytics ? {} : { $process_person_profile: false }),
    },
    groups: { organization: subject.organizationId },
  });
}

/** Independent of `POSTHOG_KEY`, since the web may identify people while the API sends nothing. */
export function analyticsErasureConfigured(): boolean {
  current();
  return Boolean(settings?.personalApiKey && settings.projectId);
}

/**
 * Deletes the person and their events (`modules/auth/analytics-erasure.ts`). PostHog's API has no
 * group deletion, so the organization's group key stays, with no property on it.
 */
export async function forgetPerson(userId: string): Promise<void> {
  current();
  // A worker missing the keys fails the job, so the erasure is reported, never silently skipped.
  if (!settings?.personalApiKey || !settings.projectId)
    throw new Error(
      "The person's deletion at PostHog is not configured in this process: set POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID (and POSTHOG_API_HOST) on the worker as on the API",
    );
  const url = `${settings.apiHost.replace(/\/+$/, "")}/api/projects/${settings.projectId}/persons/bulk_delete/`;
  await fetchWithin(
    SEND_TIMEOUT_MS,
    url,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${settings.personalApiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ distinct_ids: [userId], delete_events: true }),
      redirect: "manual",
    },
    async (response) => {
      await readAtMost(ANSWER_BYTES)(response);
      if (!response.ok)
        throw new Error(`PostHog refused the person's deletion: ${response.status}`);
    },
  );
}

/** Flushes the buffer at a process's stop (`common/shutdown.ts`). */
export async function stopAnalytics(timeoutMs: number): Promise<void> {
  const posthog = client;
  client = null;
  settings = null;
  deployedRead = false;
  await posthog?.shutdown(timeoutMs);
}
