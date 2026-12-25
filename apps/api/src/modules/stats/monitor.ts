import { dayIn } from "@app/utils/calendar";
import { HOUR } from "@app/utils/time";
import { env } from "../../config/env";
import { type Money, type StatsDefinitions, statsDefinitions } from "./definitions";
import { databaseNow, personsActive, personsAmong, signedUpIds } from "./queries";
import type { MonitorWindow } from "./schemas";

/**
 * the monitor' Stats contract at `/internal/stats`: a few counts over a window of hours, and
 * money only where a source counts it.
 */

/** In the minor unit, its currency in the label. */
interface Revenue {
  value: number;
  label: string;
}

export interface MonitorStats {
  window: { hours: number; from: string; to: string };
  /** `trials_started`, `paying` and the revenue only with a source of money. */
  metrics: {
    signups: number;
    active_users: number;
    activated: number;
    trials_started?: number;
    paying?: number;
  } & { [revenue: `mrr${string}`]: Revenue };
}

const revenueOf = (money: Money): Revenue => ({
  value: money.amountMinor,
  label: `MRR (${money.currency}, minor unit)`,
});

/** `mrr_` and the name lowercased, `_` for anything else. */
export const revenueKey = (name: string): `mrr_${string}` =>
  `mrr_${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")}`;

/** The `window_hours` hours ending at the database's clock now. */
export async function monitorStats(
  window: MonitorWindow,
  definitions: StatsDefinitions = statsDefinitions(),
  zone: string = env.STATS_TIME_ZONE,
): Promise<MonitorStats> {
  const hours = window.window_hours;
  const to = await databaseNow();
  const bounds = { from: new Date(to.getTime() - hours * HOUR), to };
  const signedUp = await signedUpIds(bounds);
  // The product's own meaning, guests left out as in every person figure.
  const activated = await personsAmong((await definitions.activatedSince(bounds)).persons);
  // A day of activity is the finest grain kept, so every day the window touches counts.
  const activeUsers = await personsActive(dayIn(bounds.from, zone), dayIn(to, zone));
  const metrics: MonitorStats["metrics"] = {
    signups: new Set(signedUp).size,
    active_users: activeUsers,
    activated: activated.size,
  };

  const sources = definitions.revenueSources;
  if (sources.length > 0) {
    const answers = await Promise.all(sources.map((source) => source.answer(bounds)));
    metrics.trials_started = answers.reduce((sum, answer) => sum + answer.trialsStarted, 0);
    metrics.paying = answers.reduce((sum, answer) => sum + answer.paying, 0);
    // One source's money is `mrr`. Several each get their own key, never added.
    answers.forEach((answer, index) => {
      const key = sources.length === 1 ? "mrr" : revenueKey(sources[index]?.name ?? "");
      metrics[key] = revenueOf(answer.monthlyRevenue);
    });
  }

  return {
    window: { hours, from: bounds.from.toISOString(), to: to.toISOString() },
    metrics,
  };
}
