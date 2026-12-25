import { SECOND } from "@app/utils/time";
import { log } from "../common/logger";
import { installCrashReporting, reportError } from "../common/observability";
import { createShutdown, flushVendors, stopOnSignals } from "../common/shutdown";
import { env } from "../config/env";
import { journalEntries } from "../db/migration-journal";
import { ownerDatabase } from "../db/owner";
import { resolveSsl } from "../db/ssl";
import { JOBS_SCHEMA_VERSION, superviseJobs } from "../integrations/pg-boss";
import { flushTracker, startTracker } from "../integrations/sentry";
import { waitForSchema } from "./schema-gate";

/**
 * pg-boss's maintenance, as the schema's owner, beside the worker (`./start.ts`): it alone gets
 * `DATABASE_MIGRATION_URL`, so the jobs run in a process that cannot change the schema.
 *
 *   bun dist/jobs/supervise.js    # a child of `dist/jobs/start.js`
 */

installCrashReporting();
startTracker();

// The schema gate's connection, as the worker's reads it.
const owner = ownerDatabase(`${env.appName}-supervise`);
let supervisor: { stop: () => Promise<void> } | null = null;

stopOnSignals(
  createShutdown({
    name: "supervise",
    drainMs: 0,
    stopMs: 5 * SECOND,
    markUnready: () => {},
    stop: async () => {
      await supervisor?.stop();
    },
    flush: flushVendors,
    flushMs: SECOND,
    close: owner.end,
  }),
);

try {
  await waitForSchema({
    db: owner.db,
    entries: await journalEntries(),
    jobsSchema: JOBS_SCHEMA_VERSION,
    allowForeignHistory: process.env.ALLOW_FOREIGN_DATABASE === "1",
  });
  supervisor = await superviseJobs(
    {
      connectionString: env.migrationUrl,
      ssl: resolveSsl(env),
      applicationName: `${env.appName}-supervise`,
      max: 2,
    },
    (error) => reportError("queue supervision failed", error),
  );
  log.info("queue supervision started");
} catch (error) {
  reportError("queue supervision did not start", error, { fatal: true });
  await flushTracker(2 * SECOND);
  await owner.end().catch(() => undefined);
  process.exit(1);
}
