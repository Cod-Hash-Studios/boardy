import type { OnDemandJobName, ScheduledJobName, WakeJobName } from "@app/types";
import { HOUR, MINUTE, secondsOf } from "@app/utils/time";
import type { QueuedJob, ScheduledJob } from "../integrations/pg-boss";
import type { WakeJob } from "../integrations/pg-boss/wake";
import { AI_QUEUED_JOBS, AI_SCHEDULED_JOBS } from "../modules/ai/jobs";
import { ARCHIVES_SCHEDULED_JOBS } from "../modules/archives/jobs";
import { AUTH_QUEUED_JOBS } from "../modules/auth/jobs";
import { BROADCASTS_SCHEDULED_JOBS } from "../modules/broadcasts/jobs";
import { COMMENTS_QUEUED_JOBS } from "../modules/comments/jobs";
import { HOSTED_QUEUED_JOBS } from "../modules/hosted/jobs";
import { NOTIFICATIONS_QUEUED_JOBS, NOTIFICATIONS_WAKE_JOBS } from "../modules/notifications/jobs";
import { ORGANIZATIONS_SCHEDULED_JOBS } from "../modules/organizations/jobs";
import { PROPOSALS_QUEUED_JOBS } from "../modules/proposals/jobs";
import { SCREENS_QUEUED_JOBS, SCREENS_SCHEDULED_JOBS } from "../modules/screens/jobs";
import { STATS_SCHEDULED_JOBS } from "../modules/stats/jobs";
import { runCleanup } from "./cleanup-tasks";

/**
 * One job per `SCHEDULED_JOBS` name, which a unit test holds. Each is
 * idempotent: the queue runs it at least once, and a retry runs it again.
 */
export function workerJobs(): ScheduledJob<ScheduledJobName>[] {
  return [
    // Every module's maintenance.
    {
      name: "cleanup",
      // Daily, at a quiet hour in UTC, off the hour other schedules crowd.
      cron: "17 3 * * *",
      run: (run) => runCleanup(new Date(), run),
      // Retries from five minutes, doubling, outlast a database restart or a
      // migration's lock. Batched deletes make an hour generous.
      failure: {
        retries: 3,
        retryDelaySeconds: secondsOf(5 * MINUTE),
        backoff: true,
        timeoutSeconds: secondsOf(HOUR),
      },
    },
    // Each module's, from its `jobs.ts`, one line per module.
    ...STATS_SCHEDULED_JOBS,
    ...ORGANIZATIONS_SCHEDULED_JOBS,
    ...BROADCASTS_SCHEDULED_JOBS,
    ...AI_SCHEDULED_JOBS,
    ...ARCHIVES_SCHEDULED_JOBS,
    ...SCREENS_SCHEDULED_JOBS,
  ];
}

/** One work per `ON_DEMAND_JOBS` name. A unit test holds them, and their payloads to ids alone. */
export function onDemandJobs(): QueuedJob<OnDemandJobName>[] {
  return [
    // Each module's, from its `jobs.ts`, one line per module.
    ...AI_QUEUED_JOBS,
    ...AUTH_QUEUED_JOBS,
    ...COMMENTS_QUEUED_JOBS,
    ...HOSTED_QUEUED_JOBS,
    ...NOTIFICATIONS_QUEUED_JOBS,
    ...PROPOSALS_QUEUED_JOBS,
    ...SCREENS_QUEUED_JOBS,
  ];
}

/** One run per `WAKE_JOBS` name, which a unit test holds. */
export function wakeJobs(): WakeJob<WakeJobName>[] {
  return [
    // Each module's, from its `jobs.ts`, one line per module.
    ...NOTIFICATIONS_WAKE_JOBS,
  ];
}
