import { LOG_MESSAGES } from "@app/utils/log-messages";
import { MONITOR_TOKEN_HEADER, sameToken, watchEventLoop, workerMetrics } from "@app/utils/metrics";
import { MINUTE } from "@app/utils/time";
import { log } from "../common/logger";
import { reportError } from "../common/observability";
import { pingDb } from "../db/client";
import type { ExecutesSql, JournalEntry } from "../db/migration-journal";
import { registerModuleHooks } from "../hooks";
import {
  type ExhaustedJob,
  JOBS_SCHEMA_VERSION,
  type JobsConnection,
  type QueuedJob,
  type RunningJobs,
  type ScheduledJob,
  startJobs,
} from "../integrations/pg-boss";
import type { WakeJob } from "../integrations/pg-boss/wake";
import { type OverdueJob, overdueJobs } from "./heartbeat";
import { waitForSchema } from "./schema-gate";

/** Reported once per lapse at `error`, the line a log store alerts on. */
export function reportOverdueJob({ job, lastSucceededAt, overdueSince }: OverdueJob): void {
  reportError(LOG_MESSAGES.jobOverdue, new Error("no run succeeded within twice its period"), {
    job,
    ...(lastSucceededAt ? { lastSucceededAt } : {}),
    overdueSince,
  });
}

export function reportJobBackOnSchedule(job: string): void {
  log.info(LOG_MESSAGES.jobBackOnSchedule, { job });
}

/** Reported once after the last allowed attempt, with that attempt's stored error. */
export function reportExhaustedJob({ job, jobId, attempts, output }: ExhaustedJob): void {
  reportError(LOG_MESSAGES.jobFailed, new Error(JSON.stringify(output)), {
    job,
    ...(jobId ? { jobId } : {}),
    attempt: attempts,
  });
}

export type WorkerPhase = "waiting for the schema" | "running" | "stopping";

export interface WorkerOptions {
  connection: JobsConnection;
  /** The application's database, which the schema gate reads. */
  db: ExecutesSql;
  entries: JournalEntry[];
  jobs: ScheduledJob[];
  onDemand?: readonly QueuedJob[];
  wakes?: readonly WakeJob[];
  /** The health port. 0 picks a free one. */
  port: number;
  /** All interfaces when absent. */
  hostname?: string;
  allowForeignHistory: boolean;
  schemaPollMs?: number;
  schemaBoundMs?: number;
  pollingIntervalSeconds?: number;
  heartbeatCheckMs?: number;
  /** Unset, `/internal/metrics` is not served. */
  monitorToken?: string;
  /** The metrics' `version`. */
  release?: string;
}

export interface Worker {
  readonly port: number;
  phase: () => WorkerPhase;
  /** Set once the schema gate lets the jobs start. */
  jobs: () => RunningJobs | null;
  /** Readiness off, running attempts end within `timeoutMs`, then the health server closes. */
  stop: (timeoutMs: number) => Promise<void>;
  /** The first step of a stop: readiness and heartbeat checks off, jobs still running. */
  drain: () => void;
  /** Rejects when the schema gate refused the database. */
  started: Promise<void>;
}

/**
 * Starts the module hooks, the health server, the schema gate, then the jobs.
 *
 * Health uses the API's paths, so one image `HEALTHCHECK` serves both:
 * - `/health/live`: 200 while the process runs, so a worker waiting for the
 *   API to migrate is not restarted.
 * - `/health` and `/health/ready`: 200 once jobs run and the database
 *   answers, so a deploy keeps the old worker until the new one runs.
 * - `/health/jobs`: 503 naming overdue jobs. Kept apart from readiness, which
 *   would refuse the very release that repairs a job.
 * - `/internal/metrics`: the monitor' view with queue depth and overdue jobs,
 *   with a token only, else a 404.
 */
export function startWorker(options: WorkerOptions): Worker {
  registerModuleHooks();

  let phase: WorkerPhase = "waiting for the schema";
  // A function, so the checks after an await read the phase a stop may have changed.
  const stopRequested = () => phase === "stopping";
  let awaited: string | undefined;
  let running: RunningJobs | null = null;
  let watchdog: ReturnType<typeof setInterval> | undefined;
  const reportedOverdue = new Set<string>();

  const overdue = async () => overdueJobs((await running?.heartbeats()) ?? [], new Date());

  const checkHeartbeats = async () => {
    try {
      const late = await overdue();
      for (const { job, lastSucceededAt, overdueSince } of late) {
        if (reportedOverdue.has(job)) continue;
        reportedOverdue.add(job);
        reportOverdueJob({ job, lastSucceededAt, overdueSince });
      }
      for (const job of reportedOverdue) {
        if (late.some((entry) => entry.job === job)) continue;
        reportedOverdue.delete(job);
        reportJobBackOnSchedule(job);
      }
    } catch (error) {
      reportError("the heartbeat check failed", error);
    }
  };

  const drain = () => {
    phase = "stopping";
    clearInterval(watchdog);
  };

  const jobsHealth = async () => {
    if (phase !== "running") {
      return Response.json({ status: "unavailable", phase }, { status: 503 });
    }
    const late = await overdue().catch(() => null);
    if (!late) return Response.json({ status: "unavailable", db: "down" }, { status: 503 });
    return Response.json(
      {
        status: late.length ? "overdue" : "ok",
        overdue: late,
        timestamp: new Date().toISOString(),
      },
      { status: late.length ? 503 : 200 },
    );
  };

  const health = async (ready: boolean) => {
    const dbOk = ready ? await pingDb() : true;
    const ok = !ready || (phase === "running" && dbOk);
    return Response.json(
      {
        status: ok ? "ok" : "unavailable",
        phase,
        ...(awaited ? { awaiting: awaited } : {}),
        ...(ready ? { db: dbOk ? "up" : "down" } : {}),
        timestamp: new Date().toISOString(),
      },
      { status: ok ? 200 : 503 },
    );
  };
  const notServed = () => new Response("Not found", { status: 404 });
  const { monitorToken } = options;
  const metrics = async (request: Request) => {
    if (
      !monitorToken ||
      request.method !== "GET" ||
      !sameToken(request.headers.get(MONITOR_TOKEN_HEADER), monitorToken)
    )
      return notServed();
    const connected = await pingDb();
    const isRunning = phase === "running";
    const queue = isRunning ? await running?.queue().catch(() => null) : null;
    // An overdue job degrades the worker, so the monitor opens an incident.
    // A failed read is unknown, never none, so it degrades too.
    const late = isRunning ? await overdue().catch(() => null) : null;
    return Response.json(
      workerMetrics({
        connected,
        running: isRunning,
        release: options.release,
        queue: queue ?? null,
        overdue: late?.map(({ job }) => job) ?? null,
      }),
      { headers: { "cache-control": "no-store" } },
    );
  };
  const routes: Record<string, (request: Request) => Promise<Response>> = {
    "/health/live": () => health(false),
    "/health": () => health(true),
    "/health/ready": () => health(true),
    "/health/jobs": () => jobsHealth(),
  };
  if (monitorToken) {
    watchEventLoop();
    routes["/internal/metrics"] = metrics;
  }

  const server = Bun.serve({
    port: options.port,
    hostname: options.hostname,
    routes,
    fetch: notServed,
  });

  const started = (async () => {
    await waitForSchema({
      db: options.db,
      entries: options.entries,
      jobsSchema: JOBS_SCHEMA_VERSION,
      allowForeignHistory: options.allowForeignHistory,
      onWaiting: (what) => {
        awaited = what;
      },
      pollMs: options.schemaPollMs,
      boundMs: options.schemaBoundMs,
    });
    awaited = undefined;
    if (stopRequested()) return;
    running = await startJobs(
      options.connection,
      options.jobs,
      {
        onError: (error, { job, jobId, attempt }) =>
          reportError(job ? "job attempt failed" : "queue error", error, { job, jobId, attempt }),
        onSucceeded: (context) => log.info("job succeeded", { ...context }),
        onExhausted: reportExhaustedJob,
      },
      {
        pollingIntervalSeconds: options.pollingIntervalSeconds,
        onDemand: options.onDemand,
        wakes: options.wakes,
      },
    );
    // A stop during startup found nothing to stop, so stop now.
    if (stopRequested()) return running.stop(0);
    phase = "running";
    watchdog = setInterval(() => void checkHeartbeats(), options.heartbeatCheckMs ?? 5 * MINUTE);
    log.info("worker started", {
      port: server.port,
      jobs: options.jobs.map(({ name, cron }) => `${name} (${cron} UTC)`),
    });
  })();

  return {
    port: server.port ?? options.port,
    phase: () => phase,
    jobs: () => running,
    started,
    drain,
    stop: async (timeoutMs) => {
      drain();
      await running?.stop(timeoutMs);
      await server.stop();
    },
  };
}
