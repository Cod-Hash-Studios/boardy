import { z } from "zod";
import { LIMITS } from "./limits";
import { AI_JOBS, AI_SCHEDULES } from "./modules/ai/jobs";
import { ARCHIVES_SCHEDULES } from "./modules/archives/jobs";
import { AUTH_JOBS } from "./modules/auth/jobs";
import { BROADCASTS_SCHEDULES } from "./modules/broadcasts/jobs";
import { COMMENTS_JOBS } from "./modules/comments/jobs";
import { HOSTED_JOBS } from "./modules/hosted/jobs";
import { NOTIFICATIONS_JOBS, NOTIFICATIONS_WAKES } from "./modules/notifications/jobs";
import { ORGANIZATIONS_SCHEDULES } from "./modules/organizations/jobs";
import { PROPOSALS_JOBS } from "./modules/proposals/jobs";
import { SCREENS_JOBS, SCREENS_SCHEDULES } from "./modules/screens/jobs";
import { STATS_SCHEDULES } from "./modules/stats/jobs";
import { names } from "./registry";

/**
 * A job payload holds only ids and closed values, so the queue's tables never keep what a person
 * wrote and the work reads fresh rows. A test refuses any payload field not built here.
 */
export const JOB_PAYLOAD_FIELDS = z.registry<{ builder: "rowId" | "externalRef" | "kindOf" }>();

export function rowId() {
  return z.uuid().register(JOB_PAYLOAD_FIELDS, { builder: "rowId" });
}

/** @public An id another system gave, never its content (the example's vendor event). */
export function externalRef() {
  return z
    .string()
    .min(1)
    .max(LIMITS.jobExternalRef)
    .register(JOB_PAYLOAD_FIELDS, { builder: "externalRef" });
}

export function kindOf<const T extends readonly [string, ...string[]]>(values: T) {
  return z.enum(values).register(JOB_PAYLOAD_FIELDS, { builder: "kindOf" });
}

/** The migrator makes each queue, and a test requires each job's work in `worker-jobs.ts`. */
export const ON_DEMAND_JOBS = names("ON_DEMAND_JOBS", {
  ai: AI_JOBS,
  auth: AUTH_JOBS,
  comments: COMMENTS_JOBS,
  hosted: HOSTED_JOBS,
  notifications: NOTIFICATIONS_JOBS,
  proposals: PROPOSALS_JOBS,
  screens: SCREENS_JOBS,
});

/** Also its queue's name. */
export type OnDemandJobName = (typeof ON_DEMAND_JOBS)[number];

/** A wake job only wakes work kept in our own table. The migrator makes its queue `stately`. */
export const WAKE_JOBS = names("WAKE_JOBS", {
  notifications: NOTIFICATIONS_WAKES,
});

/** Also its queue's name. */
export type WakeJobName = (typeof WAKE_JOBS)[number];

/** A test holds `workerJobs()` to this list. */
export const SCHEDULED_JOBS = names("SCHEDULED_JOBS", {
  // Every module's maintenance.
  platform: ["cleanup"],
  stats: STATS_SCHEDULES,
  organizations: ORGANIZATIONS_SCHEDULES,
  broadcasts: BROADCASTS_SCHEDULES,
  ai: AI_SCHEDULES,
  archives: ARCHIVES_SCHEDULES,
  screens: SCREENS_SCHEDULES,
});

/** Also its queue's name. */
export type ScheduledJobName = (typeof SCHEDULED_JOBS)[number];

// One queue per name, so a name shared across kinds fails to compile and throws at load.
names("JOB_QUEUES", { scheduled: SCHEDULED_JOBS, onDemand: ON_DEMAND_JOBS, wake: WAKE_JOBS });
