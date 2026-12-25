import { type OnDemandJobName, rowId, type ScheduledJobName } from "@app/types";
import { AI_FAILURES, type AiFailure } from "@app/types/modules/ai/enums";
import { MINUTE, SECOND, secondsOf } from "@app/utils/time";
import { z } from "zod";
import { attemptSignal } from "../../common/job-context";
import {
  type NamingOrganization,
  type OrganizationJob,
  type OrganizationJobDeclaration,
  organizationJob,
} from "../../db/jobs";
import type { Grant } from "../../db/tenant";
import {
  type FailurePolicy,
  type QueuedJob,
  retryDelayOf,
  type ScheduledJob,
} from "../../integrations/pg-boss";
import { aiRunDoor } from "./runs";
import { AI_FAILED, AiFailed } from "./service";

/** The longest `Retry-After` an attempt waits out before it fails. */
export const MAX_HONOURED_WAIT_MS = 20 * SECOND;

/**
 * The part of a `Retry-After` the retry's own delay does not cover, capped. pg-boss takes no delay
 * per failure, so a longer wait is not honoured and the next attempt may be throttled again.
 */
export function throttleWaitMs(
  retryAfterMs: number,
  policy: FailurePolicy,
  attempt: number,
): number {
  return Math.min(Math.max(retryAfterMs - retryDelayOf(policy, attempt), 0), MAX_HONOURED_WAIT_MS);
}

/** Ends early when the running attempt is given up on. */
function pause(ms: number): Promise<void> {
  const signal = attemptSignal();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** `failed` when no `AiFailed` ended the last attempt, such as an ignored timeout or a killed process. */
export function failureOfOutput(output: unknown): AiFailure {
  const named = AI_FAILED.exec(JSON.stringify(output ?? null))?.[1];
  return (AI_FAILURES as readonly string[]).includes(named ?? "") ? (named as AiFailure) : "failed";
}

/**
 * An organization job, keyed so the same work runs once. `onGiveUp` is required, since every AI
 * task is a request a person waits on and must be settled once the retries are spent.
 */
export function aiJob<S extends z.ZodObject, const N extends string>(
  job: Omit<OrganizationJobDeclaration<S, N>, "onGiveUp"> & {
    key: (payload: z.infer<S>) => string;
    onGiveUp: (grant: Grant, payload: z.infer<S>, failure: AiFailure) => Promise<void>;
    payload: NamingOrganization<S>;
  },
): OrganizationJob<S, N> {
  const { onGiveUp, ...declared } = job;
  return organizationJob<S, N>({
    ...declared,
    onGiveUp: (grant, payload, output) => onGiveUp(grant, payload, failureOfOutput(output)),
    run: async (grant, payload, run) => {
      try {
        await job.run(grant, payload, run);
      } catch (error) {
        if (
          run.attempt <= job.failure.retries &&
          error instanceof AiFailed &&
          error.retryAfterMs !== null
        )
          await pause(throttleWaitMs(error.retryAfterMs, job.failure, run.attempt));
        throw error;
      }
    },
  });
}

/** The poller checks the run again anyway, so a few retries suffice. */
const RUN_CHECK_FAILURE: FailurePolicy = {
  retries: 3,
  retryDelaySeconds: secondsOf(30 * SECOND),
  backoff: true,
  timeoutSeconds: secondsOf(2 * MINUTE),
};

/** Keyed by run, so a repeated callback is checked once. The poller covers a check that fails here. */
export const aiRunCheckJob = organizationJob({
  name: "ai.run-check",
  payload: z.object({ organizationId: rowId(), runId: rowId() }),
  key: ({ runId }) => runId,
  failure: RUN_CHECK_FAILURE,
  run: (grant, { runId }) => aiRunDoor.checkRun(grant, runId),
});

export const AI_SCHEDULED_JOBS: readonly ScheduledJob<ScheduledJobName>[] = [
  {
    name: "ai-runs",
    // Ends a run whose vendor never called back, or whose worker restarted.
    cron: "* * * * *",
    run: async () => {
      await aiRunDoor.pollDueRuns();
    },
    // The next minute's run checks what a failed one left.
    failure: {
      retries: 1,
      retryDelaySeconds: secondsOf(MINUTE),
      backoff: false,
      timeoutSeconds: secondsOf(15 * MINUTE),
    },
  },
];

export const AI_QUEUED_JOBS: readonly QueuedJob<OnDemandJobName>[] = [aiRunCheckJob];
