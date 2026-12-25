import { rowId } from "@app/types";
import { z } from "zod";
import { enqueue } from "../../db/jobs";
import type { Tx } from "../../db/tenant";
import { onDemandJob } from "../../integrations/pg-boss";
import { analyticsErasureConfigured, forgetPerson } from "../../integrations/posthog";

/** A job, so a PostHog outage or a stop after the commit loses nothing. One job per account. */
export const analyticsErasureJob = onDemandJob({
  name: "auth.analytics-erasure",
  payload: z.object({ userId: rowId() }),
  key: ({ userId }) => userId,
  failure: { retries: 5, retryDelaySeconds: 60, backoff: true, timeoutSeconds: 30 },
  run: ({ userId }) => forgetPerson(userId),
});

export async function enqueueAnalyticsErasure(userId: string, tx: Tx): Promise<void> {
  if (analyticsErasureConfigured()) await enqueue(analyticsErasureJob, [{ userId }], tx);
}
