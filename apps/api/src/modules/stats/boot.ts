import { log } from "../../common/logger";
import { type Deployment, deploymentNeeds } from "../../common/requirements";
import { env } from "../../config/env";
import { type RevenueSource, revenueSourcesHook } from "./definitions";
import { revenueKey } from "./monitor";

/** Each a parameter, so its test can plant a mistake. */
export interface StatsInputs extends Deployment {
  audience: typeof env.STATS_AUDIENCE;
  /** Without the analytics key, the web shows no banner. */
  bannerKey: boolean;
}

/** Counting by consent with no banner (no `NEXT_PUBLIC_POSTHOG_KEY`) counts no view at all. */
export function statsProblems(inputs: StatsInputs): { refused: string[]; warned: string[] } {
  return deploymentNeeds(
    [
      {
        feature:
          "the statistics count by consent, and no banner asks for it: set NEXT_PUBLIC_POSTHOG_KEY, or STATS_AUDIENCE=exempt once the CNIL's self-assessment allows it",
        required: false,
        configured: inputs.audience !== "consent" || inputs.bannerKey,
      },
    ],
    inputs,
  );
}

/**
 * Sources the monitor would read under one key, or with no key from their name
 * (`revenueKey()`). One revenue would be lost unseen.
 */
function revenueKeyProblems(sources: readonly RevenueSource[]): string[] {
  if (sources.length < 2) return [];
  const problems: string[] = [];
  const named = new Map<string, string>();
  for (const { name } of sources) {
    const key = revenueKey(name);
    const before = named.get(key);
    if (key === "mrr_") problems.push(`the revenue source "${name}" gives no key`);
    else if (before !== undefined)
      problems.push(`the revenue sources "${before}" and "${name}" both give ${key}`);
    else named.set(key, name);
  }
  return problems;
}

/**
 * Refuses sources of money the monitor cannot tell apart, and warns of statistics that count
 * nothing. Called in both processes once the hooks are filled.
 */
export function checkStats(sources: readonly RevenueSource[] = revenueSourcesHook.get()): void {
  const clashes = revenueKeyProblems(sources);
  if (clashes.length > 0)
    throw new Error(`The statistics' sources of money clash:\n  • ${clashes.join("\n  • ")}`);
  const { warned } = statsProblems({
    audience: env.STATS_AUDIENCE,
    bannerKey: env.NEXT_PUBLIC_POSTHOG_KEY !== undefined,
    production: env.isProduction,
    loopbackOnly: env.E2E_LOOPBACK_ONLY,
  });
  if (warned.length > 0) log.warn("the statistics count nothing", { needs: warned });
}
