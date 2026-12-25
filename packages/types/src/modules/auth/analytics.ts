import type { AnalyticsEventSpec } from "../../analytics";

export const AUTH_ANALYTICS_EVENTS = {
  /** The funnel step between the sign-up page and an account. */
  sign_up_started: { surfaces: ["web"], properties: {} },
} as const satisfies Record<string, AnalyticsEventSpec>;
