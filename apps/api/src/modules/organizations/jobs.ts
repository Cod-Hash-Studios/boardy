import type { ScheduledJobName } from "@app/types";
import { MINUTE, secondsOf } from "@app/utils/time";
import type { ScheduledJob } from "../../integrations/pg-boss";
import { purgeDeletedOrganizations } from "./service";

export const ORGANIZATIONS_SCHEDULED_JOBS: readonly ScheduledJob<ScheduledJobName>[] = [
  {
    name: "organization-purge",
    // Every minute is cheap: a run that finds nothing reads `organization` once.
    cron: "* * * * *",
    run: async () => {
      await purgeDeletedOrganizations();
    },
    // The next run resumes what a failed one left, since each batch commits on its own.
    failure: {
      retries: 2,
      retryDelaySeconds: secondsOf(MINUTE),
      backoff: true,
      timeoutSeconds: secondsOf(15 * MINUTE),
    },
  },
];
