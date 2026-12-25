import { reportError } from "../common/observability";
import { closeDb } from "../db/client";
import { CleanupFailed, runCleanup } from "./cleanup-tasks";

/**
 * The daily cleanup, run once by hand for an operator who wants it now:
 *
 *   bun run db:cleanup            # dev, from apps/api
 *   bun dist/jobs/cleanup.js      # production bundle
 */
try {
  await runCleanup();
} catch (error) {
  // Each failed task was reported by `runCleanup()` already.
  if (!(error instanceof CleanupFailed)) reportError("cleanup failed", error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
