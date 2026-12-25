import type { AnalyticsEvent } from "@app/types";
import type { StatsPlatform } from "@app/types/modules/stats/enums";
import { defineHook } from "../../common/hooks";

/**
 * What only the product knows of its numbers, through three hooks `src/hooks.ts` fills:
 * what makes someone activated, the onboarding steps, and where money is counted.
 */

/** `from` is included, `to` is not, in the reporting zone. */
export interface StatsBounds {
  from: Date;
  to: Date;
}

/** A repeated id counts once. */
export interface Activations {
  persons: readonly string[];
  organizations: readonly string[];
}

/** In the currency's minor unit, such as `EUR` cents. Never added to another source's. */
export interface Money {
  amountMinor: number;
  currency: string;
}

export interface RevenueFigures {
  trialsStarted: number;
  paying: number;
  monthlyRevenue: Money;
}

/**
 * One kind of money and its one source, such as RevenueCat for the stores or Stripe for the
 * web. Asked outside any transaction, and bounds its own vendor wait with `fetchWithin()`.
 * It throws only on a fault, and a throw fails the whole call.
 */
export interface RevenueSource {
  name: string;
  platform: StatsPlatform;
  answer: (bounds: StatsBounds) => Promise<RevenueFigures>;
}

export type ActivatedSince = (bounds: StatsBounds) => Promise<Activations>;

/** The product's own meaning of activated. */
export const activatedSinceHook = defineHook<ActivatedSince>("stats.activatedSince");

/** In order, each an `ANALYTICS_EVENTS` name counted among the visitors. */
export const onboardingStepsHook = defineHook<readonly AnalyticsEvent[]>("stats.onboardingSteps");

/** One source per kind of money. With none, the money figures are hidden. */
export const revenueSourcesHook = defineHook<readonly RevenueSource[]>("stats.revenueSources");

/**
 * The stub the example's removal leaves in `src/hooks.ts`.
 */
export const activatedNobody: ActivatedSince = async () => ({ persons: [], organizations: [] });

/** A test hands its own. */
export interface StatsDefinitions {
  activatedSince: ActivatedSince;
  onboardingSteps: readonly AnalyticsEvent[];
  revenueSources: readonly RevenueSource[];
}

export function statsDefinitions(): StatsDefinitions {
  return {
    activatedSince: activatedSinceHook.get(),
    onboardingSteps: onboardingStepsHook.get(),
    revenueSources: revenueSourcesHook.get(),
  };
}
