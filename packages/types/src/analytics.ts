import { LIMITS } from "./limits";
import { AUTH_ANALYTICS_EVENTS } from "./modules/auth/analytics";
import { registry } from "./registry";

/*
 * Every event product analytics may receive. No property is a free string, so a name, an
 * email or a URL cannot be typed in.
 */

/** The API sends its events after commit. */
export const ANALYTICS_SURFACES = ["web", "api"] as const;
export type AnalyticsSurface = (typeof ANALYTICS_SURFACES)[number];

export type AnalyticsPropertySpec = readonly [string, ...string[]] | "number" | "boolean" | "id";

export interface AnalyticsEventSpec {
  readonly surfaces: readonly AnalyticsSurface[];
  readonly properties: Readonly<Record<string, AnalyticsPropertySpec>>;
}

const PLATFORM_ANALYTICS_EVENTS = {
  /** LCP and INP in milliseconds, CLS times a thousand, rated by Google's thresholds. */
  web_vital_measured: {
    surfaces: ["web"],
    properties: {
      metric: ["LCP", "INP", "CLS"],
      value: "number",
      rating: ["good", "needs-improvement", "poor"],
    },
  },
} as const satisfies Record<string, AnalyticsEventSpec>;

/** Named `<subject>_<past participle>`, since a funnel reads them by name. */
export const ANALYTICS_EVENTS = registry("ANALYTICS_EVENTS", {
  platform: PLATFORM_ANALYTICS_EVENTS,
  auth: AUTH_ANALYTICS_EVENTS,
}) satisfies Record<string, AnalyticsEventSpec>;

export type AnalyticsEvent = keyof typeof ANALYTICS_EVENTS;

export type AnalyticsEventOf<S extends AnalyticsSurface> = {
  [E in AnalyticsEvent]: S extends (typeof ANALYTICS_EVENTS)[E]["surfaces"][number] ? E : never;
}[AnalyticsEvent];

declare const ANALYTICS_ID: unique symbol;

/** Made only by `analyticsId()`, which refuses anything but a UUID, so typed-in text cannot pass. */
export type AnalyticsId = string & { readonly [ANALYTICS_ID]: true };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function analyticsId(value: string): AnalyticsId {
  if (!UUID.test(value)) throw new Error("An analytics id is a UUID");
  return value as AnalyticsId;
}

type ValueOf<S> = S extends readonly string[]
  ? S[number]
  : S extends "number"
    ? number
    : S extends "boolean"
      ? boolean
      : S extends "id"
        ? AnalyticsId
        : never;

export type PropertiesOf<Properties> = {
  -readonly [P in keyof Properties]: ValueOf<Properties[P]>;
};

export type AnalyticsProperties<E extends AnalyticsEvent> = PropertiesOf<
  (typeof ANALYTICS_EVENTS)[E]["properties"]
>;

/**
 * Nothing reaches the analytics vendor before consent, and no API event names a person without it.
 * It is asked again after `LIMITS.consentRenewalDays` or once `CONSENT_VERSION` moves.
 */
export const CONSENT_COOKIE = "consent";
/**
 * `__Host-` stops a parent-domain host from planting a consent never given. Local development
 * skips it because a browser may refuse the prefix over http.
 */
export const CONSENT_COOKIE_IN_PRODUCTION = "__Host-consent";
export function consentCookieName(production: boolean): string {
  return production ? CONSENT_COOKIE_IN_PRODUCTION : CONSENT_COOKIE;
}
/** Raise it when the banner's copy or ask changes, so every earlier choice is asked again. */
export const CONSENT_VERSION = 1;
export const CONSENT_CHOICES = ["granted", "denied"] as const;
export type ConsentChoice = (typeof CONSENT_CHOICES)[number];

/** `decidedAt` is in milliseconds since the epoch. */
export interface Consent {
  choice: ConsentChoice;
  version: number;
  decidedAt: number;
}

export const CONSENT_RENEWAL_DAYS = LIMITS.consentRenewalDays;
