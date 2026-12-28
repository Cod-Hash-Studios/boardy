import { rowId } from "@app/types";
import { MINUTE, secondsOf } from "@app/utils/time";
import { z } from "zod";
import { enqueue } from "../../db/jobs";
import type { Tx } from "../../db/tenant";
import { onDemandJob } from "../../integrations/pg-boss";
import { eraseHosted, hostsAgents } from "../../integrations/runner";

/** A job, so a runner that does not answer as an account is deleted keeps nothing of it for long. */
export const hostedEraseJob = onDemandJob({
  name: "hosted.erase",
  payload: z.object({ userId: rowId() }),
  key: ({ userId }) => userId,
  // Doubling from ten minutes, five tries outlast a deployment or a machine put back.
  failure: {
    retries: 5,
    retryDelaySeconds: secondsOf(10 * MINUTE),
    backoff: true,
    timeoutSeconds: 90,
  },
  run: ({ userId }) => eraseHosted(userId),
});

export async function eraseWithAccount(userId: string, tx: Tx): Promise<void> {
  if (hostsAgents()) await enqueue(hostedEraseJob, [{ userId }], tx);
}
