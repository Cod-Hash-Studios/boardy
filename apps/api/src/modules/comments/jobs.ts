import type { OnDemandJobName } from "@app/types";
import { rowId } from "@app/types";
import { MINUTE, SECOND, secondsOf } from "@app/utils/time";
import { z } from "zod";
import { organizationJob } from "../../db/jobs";
import type { QueuedJob } from "../../integrations/pg-boss";
import { attachThread } from "./attach";

/** Enqueued as a thread is pinned, and by the cleanup for one that never was looked at. */
export const attachThreadJob = organizationJob({
  name: "comments.attach",
  payload: z.object({ organizationId: rowId(), threadId: rowId() }),
  failure: {
    retries: 2,
    retryDelaySeconds: secondsOf(5 * SECOND),
    backoff: true,
    timeoutSeconds: secondsOf(2 * MINUTE),
  },
  run: (grant, { threadId }) => attachThread(grant, threadId),
});

export const COMMENTS_QUEUED_JOBS: readonly QueuedJob<OnDemandJobName>[] = [attachThreadJob];
