import { countStatsEvent, countStatsView } from "@app/data/modules/stats/service";
import {
  type AnalyticsEventOf,
  type AnalyticsProperties,
  analyticsId,
  CONSENT_RENEWAL_DAYS,
  CONSENT_VERSION,
  type Consent,
  type ConsentChoice,
  consentCookieName,
} from "@app/types";
import { consentCookieValue, consentOf } from "@app/utils/consent";
import { DAY, secondsOf } from "@app/utils/time";
import type { PostHog } from "posthog-js/dist/module.no-external";
import { reportError } from "../observability";
import { type PageContext, pageViewProperties, scrubbedEvent, UTM_PARAMETERS } from "./scrub";

/**
 * The web's one importer of `posthog-js`. The SDK is not even loaded until the consent cookie
 * says `granted`, so before that nothing leaves and nothing is stored.
 * Only registry events go out, with the internal ids alone. Every automatic capture is off,
 * and replay stays off until its masking is measured under the CSP.
 * Every request goes to our relay, so the CSP keeps `connect-src 'self'`.
 */

/** Names no vendor, since blockers list vendor names. */
export const ANALYTICS_RELAY_PATH = "/api/usage";

let client: PostHog | null = null;
let starting: Promise<PostHog | null> | null = null;
let page: PageContext | null = null;
/** Applied once the SDK runs. */
let identity: { userId: string | null; organizationId: string | null } = {
  userId: null,
  organizationId: null,
};

/** `__Host-consent` in production, so no other host of the parent domain can set it. */
const PRODUCTION = process.env.NODE_ENV === "production";
const CONSENT_NAME = consentCookieName(PRODUCTION);

/** `null` when the banner must ask. */
export function currentConsent(): Consent | null {
  return consentOf(
    typeof document === "undefined" ? null : document.cookie,
    Date.now(),
    CONSENT_NAME,
  );
}

export async function decideConsent(choice: ConsentChoice, key: string): Promise<Consent> {
  const consent = { choice, version: CONSENT_VERSION, decidedAt: Date.now() };
  // biome-ignore lint/suspicious/noDocumentCookie: the consent is our own first-party cookie, which the API reads too.
  document.cookie = `${CONSENT_NAME}=${consentCookieValue(consent)}; Path=/; Max-Age=${secondsOf(CONSENT_RENEWAL_DAYS * DAY)}; SameSite=Lax${PRODUCTION ? "; Secure" : ""}`;
  if (choice === "granted") await startAnalytics(key);
  else stopAnalytics();
  return consent;
}

function consented(): boolean {
  return currentConsent()?.choice === "granted";
}

/** A test passes its own loader. */
type LoadSdk = () => Promise<{ posthog: PostHog }>;
const loadSdk: LoadSdk = () => import("posthog-js/dist/module.no-external");

/** `null` unless the consent is `granted`. */
export function startAnalytics(key: string, load: LoadSdk = loadSdk): Promise<PostHog | null> {
  if (!consented()) return Promise.resolve(null);
  if (client) {
    client.set_config({ disable_persistence: false });
    if (client.has_opted_out_capturing()) client.opt_in_capturing({ captureEventName: false });
    applyIdentity(client);
    return Promise.resolve(client);
  }
  if (starting) return starting;
  const attempt: Promise<PostHog | null> = load()
    .then(({ posthog }) => {
      // Checked again: a refusal during the load found no client to stop, and `init()` would write storage.
      if (!consented()) {
        starting = null;
        return null;
      }
      posthog.init(key, {
        api_host: `${window.location.origin}${ANALYTICS_RELAY_PATH}`,
        ui_host: null,
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        capture_dead_clicks: false,
        capture_exceptions: false,
        capture_performance: false,
        rageclick: false,
        enable_heatmaps: false,
        disable_session_recording: true,
        disable_surveys: true,
        disable_product_tours: true,
        disable_conversations: true,
        disable_web_experiments: true,
        disable_external_dependency_loading: true,
        advanced_disable_flags: true,
        advanced_disable_toolbar_metrics: true,
        // The relay reads each event to check the project key.
        disable_compression: true,
        request_batching: false,
        save_referrer: false,
        mask_personal_data_properties: true,
        person_profiles: "identified_only",
        // The SDK drops events from automated browsers, the end-to-end suite's included.
        // Crawlers never accept the banner, so the filter adds nothing.
        opt_out_useragent_filter: true,
        // The cookie decides, not the SDK's opt-out, which lives in a store a refusal wipes.
        before_send: (event) =>
          event && page && consented()
            ? scrubbedEvent(
                event,
                event.event === WEB_VITAL ? (landingPage ?? page) : page,
                event.event === "$pageview"
                  ? pageViewProperties(page, document.referrer, window.location.search)
                  : null,
              )
            : null,
      });
      // `/e/` would hit Next's trailing-slash 308, which the SDK does not follow with its body.
      // The relay maps `/e` to PostHog's `/e/`.
      posthog.analyticsDefaultEndpoint = "/e";
      client = posthog;
      applyIdentity(posthog);
      return posthog;
    })
    // Reported, never thrown: the banner awaits this. Forgotten, so the next grant tries again.
    .catch((error: unknown) => {
      if (starting === attempt) starting = null;
      reportError("the analytics did not start", error);
      return null;
    });
  starting = attempt;
  return attempt;
}

/** Wipes the SDK's cookies and stores. The consent cookie stays, saying `denied`. */
export function stopAnalytics(): void {
  if (client) {
    // Order matters: `reset()` also clears the opt-out marker.
    client.reset();
    client.opt_out_capturing();
    client.set_config({ disable_persistence: true });
  }
  wipeVendorStorage();
}

const VENDOR_KEY = /^(__)?ph_|posthog/i;

/**
 * The host and each parent down to two labels, widest last. posthog-js writes its cookie on the
 * widest domain the browser accepts, which an expiry without `Domain` does not reach.
 * A browser ignores a public suffix, so listing one is harmless.
 */
export function vendorCookieDomains(hostname: string): string[] {
  const labels = hostname.split(".");
  if (labels.length < 2 || !/[a-z]/i.test(labels.at(-1) ?? "") || hostname.includes(":")) return [];
  return labels.slice(0, -1).map((_, index) => labels.slice(index).join("."));
}

function wipeVendorStorage(): void {
  for (const store of [window.localStorage, window.sessionStorage]) {
    for (const name of Object.keys(store)) if (VENDOR_KEY.test(name)) store.removeItem(name);
  }
  const domains = vendorCookieDomains(window.location.hostname);
  for (const pair of document.cookie.split(";")) {
    const name = pair.split("=")[0]?.trim() ?? "";
    if (!VENDOR_KEY.test(name)) continue;
    for (const at of ["", ...domains.map((domain) => `; Domain=.${domain}`)]) {
      // biome-ignore lint/suspicious/noDocumentCookie: expiring the SDK's own cookies on a refusal.
      document.cookie = `${name}=; Path=/${at}; Max-Age=0`;
    }
  }
}

function applyIdentity(posthog: PostHog): void {
  if (identity.userId && posthog.get_distinct_id() !== identity.userId)
    posthog.identify(identity.userId);
  if (identity.organizationId) posthog.group("organization", identity.organizationId);
}

/** The internal user id alone: no name, no e-mail. */
export function identify(userId: string): void {
  identity = { ...identity, userId: analyticsId(userId) };
  if (client) applyIdentity(client);
}

export function group(organizationId: string): void {
  identity = { ...identity, organizationId: analyticsId(organizationId) };
  if (client) applyIdentity(client);
}

/** Called on sign-out and session end, so the next person here is counted apart. */
export function resetAnalytics(): void {
  identity = { userId: null, organizationId: null };
  uncounted = false;
  client?.reset();
}

/** @public A product's events, sent with consent; kept while nothing counts one yet. */
export function track<E extends AnalyticsEventOf<"web">>(
  event: E,
  properties: AnalyticsProperties<E>,
): void {
  if (consented()) client?.capture(event, properties);
}

/** Call it on each navigation. */
export function setPage(context: PageContext): void {
  page = context;
  landingPage ??= context;
}

/** A Web Vital covers the whole document load, so it is sent under the landing route. */
let landingPage: PageContext | null = null;

const WEB_VITAL = "web_vital_measured";

/** Sent by beacon: CLS and INP arrive as the page hides, when a plain request can be cut. */
export function trackVital(properties: AnalyticsProperties<typeof WEB_VITAL>): void {
  if (consented()) client?.capture(WEB_VITAL, properties, { transport: "sendBeacon" });
}

export function trackPageView(): void {
  if (page && consented()) client?.capture("$pageview");
}

/** A platform admin's or an impersonation's views are left uncounted. The API's counts stay estimates. */
let uncounted = false;

/** Sends or drops the held views. */
export function countViewsOf(viewer: { admin: boolean; impersonated: boolean }): void {
  uncounted = viewer.admin || viewer.impersonated;
  const held = queued;
  queued = null;
  for (const pattern of held ?? []) countView(pattern);
}

/** Views held until a signed-in page load knows its viewer. `null` when nothing holds them. */
let queued: string[] | null = null;

/** Called by `AnalyticsIdentity` on mount. */
export function holdViews(): void {
  queued ??= [];
}

/** Read once per page load. */
let landing: { entry: string; referrer?: string; utm: Record<string, string> } | null = null;

const UTM_FIELDS = {
  utm_source: "utmSource",
  utm_medium: "utmMedium",
  utm_campaign: "utmCampaign",
} as const satisfies Record<(typeof UTM_PARAMETERS)[number], string>;

function landingOf(pattern: string): NonNullable<typeof landing> {
  const params = new URLSearchParams(window.location.search);
  const utm: Record<string, string> = {};
  for (const name of UTM_PARAMETERS) {
    const value = params.get(name);
    if (value) utm[UTM_FIELDS[name]] = value;
  }
  const referrer = document.referrer ? new URL(document.referrer).host : "";
  return { entry: pattern, ...(referrer ? { referrer } : {}), utm };
}

/**
 * A view for the product's own statistics: never the URL, nothing stored on the device.
 * Sent unless the visitor refused, since the API decides whom it counts. Never awaited.
 */
export function countView(pattern: string): void {
  if (uncounted || currentConsent()?.choice === "denied") return;
  landing ??= landingOf(pattern);
  if (queued) {
    queued.push(pattern);
    return;
  }
  const { entry, referrer, utm } = landing;
  countStatsView({
    platform: "web",
    pattern,
    entry,
    ...(referrer ? { referrer } : {}),
    ...utm,
  }).catch(() => undefined);
}

/** Each funnel step counts once per page load. */
const countedEvents = new Set<AnalyticsEventOf<"web">>();

/**
 * A funnel step for the product's own statistics, posted like a view.
 * Dropped while the viewer is not known yet, unlike a view, which is held.
 */
export function countEvent(name: AnalyticsEventOf<"web">, pattern: string): void {
  if (uncounted || queued || countedEvents.has(name)) return;
  if (currentConsent()?.choice === "denied") return;
  countedEvents.add(name);
  landing ??= landingOf(pattern);
  const { entry, referrer, utm } = landing;
  countStatsEvent({
    platform: "web",
    name,
    pattern,
    entry,
    ...(referrer ? { referrer } : {}),
    ...utm,
  }).catch(() => undefined);
}

/** The next view becomes the landing of a new visit. */
export function forgetVisit(): void {
  landing = null;
  uncounted = false;
  queued = null;
  countedEvents.clear();
}
