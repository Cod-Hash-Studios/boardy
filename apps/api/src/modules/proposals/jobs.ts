import type { OnDemandJobName } from "@app/types";
import { kindOf, rowId } from "@app/types";
import { IMAGE_SIZES } from "@app/types/modules/screens/enums";
import { MINUTE, SECOND, secondsOf } from "@app/utils/time";
import { z } from "zod";
import { organizationJob } from "../../db/jobs";
import type { QueuedJob } from "../../integrations/pg-boss";
import { drawProposalImage } from "./work";

/** One asking stands for those of the same seconds, as a section's image does. */
const WINDOW_MS = 2 * SECOND;

/** Asked by the proposal's image route, drawn again once it, its screen or the size changed. */
export const drawProposalImageJob = organizationJob({
  name: "proposals.draw-image",
  payload: z.object({
    organizationId: rowId(),
    proposalId: rowId(),
    screenId: rowId(),
    size: kindOf(IMAGE_SIZES),
  }),
  key: ({ proposalId, screenId, size }) =>
    `${proposalId}:${screenId}:${size}:${Math.floor(Date.now() / WINDOW_MS)}`,
  failure: {
    retries: 2,
    retryDelaySeconds: secondsOf(5 * SECOND),
    backoff: true,
    timeoutSeconds: secondsOf(2 * MINUTE),
  },
  run: (grant, { proposalId, screenId, size }) =>
    drawProposalImage(grant, { proposalId, screenId, size }),
});

export const PROPOSALS_QUEUED_JOBS: readonly QueuedJob<OnDemandJobName>[] = [drawProposalImageJob];
