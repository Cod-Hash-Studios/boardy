import type { ScheduledJobName } from "@app/types";
import { HOUR, MINUTE, secondsOf } from "@app/utils/time";
import type { ScheduledJob } from "../../integrations/pg-boss";
import { rollUpPastDays } from "./service";

/** Listed by `workerJobs()` (`jobs/worker-jobs.ts`). */
export const STATS_SCHEDULED_JOBS: readonly ScheduledJob<ScheduledJobName>[] = [
  {
    name: "stats-rollup",
    // Hourly, so a day's hashes and salt outlive its end by an hour at most in any zone.
    // A run with no past day reads three indexes.
    cron: "7 * * * *",
    run: async () => {
      await rollUpPastDays();
    },
    // The next hourly run finds what a failed one left.
    failure: {
      retries: 2,
      retryDelaySeconds: secondsOf(5 * MINUTE),
      backoff: true,
      timeoutSeconds: secondsOf(HOUR),
    },
  },
];
