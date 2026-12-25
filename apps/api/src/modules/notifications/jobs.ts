import type { OnDemandJobName, WakeJobName } from "@app/types";
import type { QueuedJob } from "../../integrations/pg-boss";
import type { WakeJob } from "../../integrations/pg-boss/wake";
import { DRAIN_JOBS, deliverNotificationJob } from "./delivery";

export const NOTIFICATIONS_QUEUED_JOBS: readonly QueuedJob<OnDemandJobName>[] = [
  deliverNotificationJob,
];

export const NOTIFICATIONS_WAKE_JOBS: readonly WakeJob<WakeJobName>[] = Object.values(DRAIN_JOBS);
