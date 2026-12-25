/**
 * Product statistics: days of activity written by `auth`'s middleware, the worker's rollup
 * of past days, the three product hooks (`./definitions.ts`), and the monitor' `/internal/stats`
 * (`./monitor.ts`).
 */
export { checkStats } from "./boot";
export {
  type Activations,
  activatedNobody,
  activatedSinceHook,
  onboardingStepsHook,
  type RevenueSource,
  revenueSourcesHook,
  type StatsBounds,
  type StatsDefinitions,
} from "./definitions";
export { type MonitorStats, monitorStats } from "./monitor";
export { monitorWindowSchema } from "./schemas";
export { recordActivity, rollUpPastDays } from "./service";
