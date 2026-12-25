import { SECOND } from "@app/utils/time";
import { installCrashReporting, reportError } from "../common/observability";
import { createShutdown, flushVendors, stopOnSignals } from "../common/shutdown";
import { env } from "../config/env";
import { closeDb, db, refuseSchemaPowers } from "../db/client";
import { startJobSender, stopJobSender } from "../db/jobs";
import { journalEntries } from "../db/migration-journal";
import { resolveSsl } from "../db/ssl";
import { flushTracker, startTracker } from "../integrations/sentry";
import { startWorker } from "./start-worker";
import { WORKER_STOP } from "./stop-plan";
import { onDemandJobs, wakeJobs, workerJobs } from "./worker-jobs";

/**
 * The worker process, from the API's image. It runs the queued jobs and
 * serves only its health. A child of `./start.ts`, which runs pg-boss's
 * maintenance beside it.
 *
 *   bun run dev:worker            # dev, from apps/api (`bun dev` runs it)
 *   bun dist/jobs/start.js        # production bundle
 */

installCrashReporting();
startTracker();

await refuseSchemaPowers();

// Started outside any transaction.
await startJobSender();

const worker = startWorker({
  connection: {
    // The application's role: working and scheduling write rows alone. The owner's maintenance
    // runs beside it, in `./supervise.ts`.
    connectionString: env.DATABASE_URL,
    ssl: resolveSsl(env),
    applicationName: `${env.appName}-queue`,
    // pg-boss's own pool. The jobs use the application's.
    max: 3,
  },
  db,
  entries: await journalEntries(),
  jobs: workerJobs(),
  onDemand: onDemandJobs(),
  wakes: wakeJobs(),
  port: env.WORKER_PORT,
  hostname: env.listenHostname,
  allowForeignHistory: process.env.ALLOW_FOREIGN_DATABASE === "1",
  monitorToken: env.MONITOR_TOKEN,
  release: env.RELEASE,
});

/** The API's stop without the drain, since nothing routes requests here. Numbers in `./stop-plan.ts`. */
stopOnSignals(
  createShutdown({
    name: "worker",
    drainMs: 0,
    stopMs: WORKER_STOP.stopMs,
    markUnready: worker.drain,
    stop: () => worker.stop(WORKER_STOP.attemptsMs),
    flush: flushVendors,
    flushMs: WORKER_STOP.flushMs,
    close: async () => {
      await stopJobSender();
      await closeDb();
    },
  }),
);

try {
  await worker.started;
} catch (error) {
  // The schema gate or pg-boss refused. The host restarts the worker.
  reportError("the worker did not start", error, { fatal: true });
  await flushTracker(2 * SECOND);
  await worker.stop(0).catch(() => undefined);
  await closeDb().catch(() => undefined);
  process.exit(1);
}
