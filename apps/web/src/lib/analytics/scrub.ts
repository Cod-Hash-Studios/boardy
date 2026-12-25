/**
 * An analytics event names its page by route pattern, referrer host and allowlisted UTM only.
 * Never the URL, its query, the referrer path or the title, which the SDK adds on its own.
 * `scrubbedEvent()` is the SDK's `before_send`. It keeps an allowlist, so a key a later SDK adds is dropped.
 */
import { ANALYTICS_EVENTS, type AnalyticsEventSpec } from "@app/types";

/** `utm_term` and `utm_content` are free text and are never kept. */
export const UTM_PARAMETERS = ["utm_source", "utm_medium", "utm_campaign"] as const;
/** A short token, never free text such as a name or an address. */
const UTM_VALUE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/** Set by the door on every navigation (`setPage()`). */
export interface PageContext {
  /** `https://app.example`, with no path. */
  origin: string;
  /** The route pattern, such as `/invoices/[id]`. */
  pattern: string;
}

export function pageViewProperties(
  page: PageContext,
  referrer: string,
  search: string,
): Record<string, string> {
  const properties: Record<string, string> = {};
  const referrerHost = hostOf(referrer);
  if (referrerHost) properties.referrer_host = referrerHost;
  const params = new URLSearchParams(search);
  for (const name of UTM_PARAMETERS) {
    const value = params.get(name);
    if (value && UTM_VALUE.test(value)) properties[name] = value;
  }
  return { ...properties, ...addressOf(page) };
}

function hostOf(url: string): string | null {
  try {
    return url ? new URL(url).host || null : null;
  } catch {
    return null;
  }
}

function addressOf(page: PageContext): Record<string, string> {
  return {
    $current_url: `${page.origin}${page.pattern}`,
    $pathname: page.pattern,
    $host: new URL(page.origin).host,
  };
}

/**
 * None of these holds an address, a query, a referrer or page text.
 * Check them against the SDK on each upgrade: a renamed key is dropped, never passed.
 */
const SDK_KEYS: ReadonlySet<string> = new Set([
  "token",
  "distinct_id",
  "$device_id",
  "$anon_distinct_id",
  "$user_id",
  "$is_identified",
  "$session_id",
  "$window_id",
  "$pageview_id",
  "$insert_id",
  "$time",
  "$lib",
  "$lib_version",
  "$lib_custom_api_host",
  "$sdk_dist_channel",
  "$config_defaults",
  "$configured_session_timeout_ms",
  "$initialization_time",
  "$browser",
  "$browser_version",
  "$browser_language",
  "$browser_language_prefix",
  "$os",
  "$os_version",
  "$device",
  "$device_type",
  "$raw_user_agent",
  "$timezone",
  "$timezone_offset",
  "$screen_height",
  "$screen_width",
  "$viewport_height",
  "$viewport_width",
  "$groups",
  "$group_type",
  "$group_key",
  "$process_person_profile",
]);

const REGISTRY_KEYS: ReadonlySet<string> = new Set(
  Object.values<AnalyticsEventSpec>(ANALYTICS_EVENTS).flatMap((spec) =>
    Object.keys(spec.properties),
  ),
);

type Properties = Record<string, unknown>;

/** The page's own properties never come from the SDK's raw copy, only from the door. */
function allowed(properties: Properties): Properties {
  return Object.fromEntries(
    Object.entries(properties).filter(([name]) => SDK_KEYS.has(name) || REGISTRY_KEYS.has(name)),
  );
}

interface Event {
  properties: Properties;
  $set?: Properties;
  $set_once?: Properties;
}

/** Nothing is set on the person: the door identifies by the internal id alone. */
export function scrubbedEvent<E extends Event>(
  event: E,
  page: PageContext,
  pageView: Record<string, string> | null,
): E {
  const { $set: _set, $set_once: _setOnce, ...rest } = event;
  return {
    ...rest,
    properties: { ...allowed(event.properties), ...(pageView ?? {}), ...addressOf(page) },
  } as E;
}
