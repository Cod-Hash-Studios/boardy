import type { ScheduledJobName } from "@app/types";
import { MINUTE, secondsOf } from "@app/utils/time";
import type { ScheduledJob } from "../../integrations/pg-boss";
import { purgeExpiredArchives } from "./service";

export const ARCHIVES_SCHEDULED_JOBS: readonly ScheduledJob<ScheduledJobName>[] = [
  {
    name: "archives-purge",
    // Daily, at night: a day's precision is all the 30 days ask.
    cron: "17 3 * * *",
    run: async () => {
      await purgeExpiredArchives();
    },
    // A rerun finds what a failed one left, since each entry commits on its own.
    failure: {
      retries: 2,
      retryDelaySeconds: secondsOf(15 * MINUTE),
      backoff: true,
      timeoutSeconds: secondsOf(30 * MINUTE),
    },
  },
];
