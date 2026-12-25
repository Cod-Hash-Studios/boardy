import type { OnDemandJobName } from "@app/types";
import type { QueuedJob } from "../../integrations/pg-boss";
import { analyticsErasureJob } from "./analytics-erasure";

/** The work of each name in `AUTH_JOBS`. */
export const AUTH_QUEUED_JOBS: readonly QueuedJob<OnDemandJobName>[] = [analyticsErasureJob];
