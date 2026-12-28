import type { HOSTED_JOBS } from "@app/types/modules/hosted/jobs";
import type { QueuedJob } from "../../integrations/pg-boss";
import { hostedEraseJob } from "./erasure";

export const HOSTED_QUEUED_JOBS: QueuedJob<(typeof HOSTED_JOBS)[number]>[] = [hostedEraseJob];
