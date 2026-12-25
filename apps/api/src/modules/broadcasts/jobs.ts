import type { ScheduledJobName } from "@app/types";
import { MINUTE, secondsOf } from "@app/utils/time";
import type { ScheduledJob } from "../../integrations/pg-boss";
import { runDueBroadcasts } from "./service";

export const BROADCASTS_SCHEDULED_JOBS: readonly ScheduledJob<ScheduledJobName>[] = [
  {
    name: "broadcasts-due",
    cron: "* * * * *",
    run: async () => {
      await runDueBroadcasts();
    },
    // One retry is enough: each batch commits on its own and the next minute resumes.
    failure: {
      retries: 1,
      retryDelaySeconds: secondsOf(MINUTE),
      backoff: false,
      timeoutSeconds: secondsOf(2 * MINUTE),
    },
  },
];
