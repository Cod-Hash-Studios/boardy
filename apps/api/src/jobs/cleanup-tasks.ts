import { log } from "../common/logger";
import { reportError } from "../common/observability";
import { env } from "../config/env";
import { BATCH_SIZE, type MaintenanceTask } from "../db/batch";
import { db } from "../db/client";
import type { Executor } from "../db/tenant";
import type { JobRun } from "../integrations/pg-boss";
import { agentsMaintenance } from "../modules/agents/maintenance";
import { aiMaintenance } from "../modules/ai/maintenance";
import { auditMaintenance } from "../modules/audit/maintenance";
import { authMaintenance } from "../modules/auth/maintenance";
import { broadcastsMaintenance } from "../modules/broadcasts/maintenance";
import { commentsMaintenance } from "../modules/comments/maintenance";
import { idempotencyMaintenance } from "../modules/idempotency/maintenance";
import { liveMaintenance } from "../modules/live/maintenance";
import { notificationsMaintenance } from "../modules/notifications/maintenance";
import { organizationsMaintenance } from "../modules/organizations/maintenance";
import { proposalsMaintenance } from "../modules/proposals/maintenance";
import { rateLimitMaintenance } from "../modules/rate-limit/maintenance";
import { screensMaintenance } from "../modules/screens/maintenance";
import { statsMaintenance } from "../modules/stats/maintenance";
import { storageMaintenance } from "../modules/storage/maintenance";

/**
 * The cleanup's tasks, each from its module's `maintenance.ts`. Kept apart
 * from the entry points, which run at import, so a test can load it.
 */
export function cleanupTasks(
  now: Date,
  auditRetentionDays: number,
  batchSize = BATCH_SIZE,
): MaintenanceTask[] {
  return [
    ...authMaintenance(now, batchSize),
    ...rateLimitMaintenance(batchSize),
    ...auditMaintenance(auditRetentionDays, batchSize),
    ...organizationsMaintenance(now, batchSize),
    ...idempotencyMaintenance(batchSize),
    ...aiMaintenance(batchSize),
    // Exports past their 24 hours, before the sweep takes their files.
    ...screensMaintenance(),
    ...storageMaintenance(),
    ...statsMaintenance(undefined, batchSize),
    // A broadcast's counts frozen before the purge takes its rows.
    ...broadcastsMaintenance(),
    ...notificationsMaintenance(batchSize),
    ...liveMaintenance(batchSize),
    ...agentsMaintenance(batchSize),
    ...commentsMaintenance(),
    ...proposalsMaintenance(batchSize),
    // Each module's, from its `maintenance.ts`, one line per module, in the cleanup's order.
  ];
}

export interface CleanupOutcome {
  counts: string[];
  /** Report these through `reportError()`: a Drizzle error's message holds its bound parameters. */
  failures: { label: string; error: unknown }[];
}

/**
 * Runs the tasks in turn and collects failures, so one broken task does not
 * stop the others. Serial, since `Promise.all` would end the job while tasks
 * still run. Inside a transaction, one failure fails every later task.
 */
export async function runTasks(
  tasks: MaintenanceTask[],
  tx: Executor = db,
): Promise<CleanupOutcome> {
  const counts: string[] = [];
  const failures: CleanupOutcome["failures"] = [];
  for (const task of tasks) {
    try {
      counts.push(`${await task.run(tx)} ${task.label}`);
    } catch (error) {
      failures.push({ label: task.label, error });
    }
  }
  return { counts, failures };
}

export class CleanupFailed extends Error {
  override name = "CleanupFailed";
}

/**
 * Runs every task, logs what each removed, and reports each failure. Then it
 * throws `CleanupFailed`, so the worker retries. Every task is idempotent.
 */
export async function runCleanup(now = new Date(), run?: JobRun): Promise<void> {
  const { counts, failures } = await runTasks(cleanupTasks(now, env.AUDIT_RETENTION_DAYS));
  log.info("cleanup ran", {
    ...run,
    removed: counts,
    failed: failures.map(({ label }) => label),
  });
  for (const { label, error } of failures) {
    reportError("cleanup task failed", error, { job: "cleanup", subject: label, ...run });
  }
  if (failures.length > 0) {
    throw new CleanupFailed(
      `${failures.length} cleanup task(s) failed: ${failures.map(({ label }) => label).join(", ")}`,
    );
  }
}
