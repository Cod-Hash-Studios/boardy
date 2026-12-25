#!/usr/bin/env bun

/**
 * The API's and the worker's share of the log contract's fixture, printed as
 * JSON for `scripts/log-contract.ts`. Each line goes through its real code
 * path with production's switches, so it is the JSON production writes.
 */

import { LOG_MESSAGES } from "@app/utils/log-messages";
import { LEVEL_RANK } from "@app/utils/log-record";
import { apiMetrics, workerMetrics } from "@app/utils/metrics";
import { REQUEST_ID_PATTERN } from "@app/utils/request-id";
import { DURATION_BOUNDS_MS, requestTally } from "@app/utils/request-tally";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import {
  reportExhaustedJob,
  reportJobBackOnSchedule,
  reportOverdueJob,
} from "../src/jobs/start-worker";
import { createBackgroundTasks } from "../src/modules/auth/background";

/** Passed by `scripts/log-contract.ts`. */
const GIVEN = JSON.parse(Bun.argv[2] ?? "{}") as {
  release: string;
  requestId: string;
  jobId: string;
  job: string;
};

type Line = Record<string, unknown>;

/** Captures the JSON lines `run` writes, then restores the console. */
async function linesDuring(run: () => unknown): Promise<Line[]> {
  const written: Line[] = [];
  const keep = (first: unknown) => {
    if (typeof first === "string" && first.startsWith("{")) written.push(JSON.parse(first) as Line);
  };
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const kept = methods.map((method) => [method, console[method]] as const);
  for (const method of methods) console[method] = keep;
  try {
    await run();
  } finally {
    for (const [method, write] of kept) console[method] = write;
  }
  return written;
}

function lineOf(lines: Line[], msg: string): Line {
  const found = lines.filter((line) => line.msg === msg);
  if (found.length !== 1) throw new Error(`expected one "${msg}" line, found ${found.length}`);
  return found[0] as Line;
}

// The switches production reads: JSON lines, its environment, a release.
// The screens' origin as production holds it, which its boot check refuses otherwise.
Object.assign(env, {
  isProduction: true,
  deployment: "production",
  RELEASE: GIVEN.release,
  SCREENS_ORIGIN: "https://screens.log-contract.test",
  SCREENS_SIGNING_SECRET: "log-contract-screens-signing-secret-".repeat(2),
});

// The real application, plus two routes of an operation's shape.
const app = createApp({ monitorToken: null, statsKey: null });
app.get("/api/v1/projects/:id", (c) => c.json({ data: {} }));
app.get("/api/v1/projects/:id/export", () => {
  throw new Error("the export's renderer stopped");
});
const headers = { "x-request-id": GIVEN.requestId };
const served = await linesDuring(() => app.request("/api/v1/projects/42", { headers }));
const failed = await linesDuring(() => app.request("/api/v1/projects/42/export", { headers }));

const jobs = await linesDuring(() => {
  reportOverdueJob({
    job: GIVEN.job,
    lastSucceededAt: "2026-01-13T06:00:02.000Z",
    overdueSince: "2026-01-15T06:00:02.000Z",
  });
  reportJobBackOnSchedule(GIVEN.job);
  reportExhaustedJob({
    job: GIVEN.job,
    jobId: GIVEN.jobId,
    attempts: 3,
    output: { message: "the digest's provider answered 503" },
  });
});
const emails = await linesDuring(async () => {
  const tasks = createBackgroundTasks();
  tasks.track(Promise.reject(new Error("the email provider refused the send")));
  await tasks.settle(1_000);
});

// 20 requests answered fast and 2 slow: the 95th percentile is the slow ones' bucket.
const tally = requestTally();
for (let i = 0; i < 20; i++) tally.note(200, 40);
tally.note(200, 1_200);
tally.note(503, 1_400);

const worker = { connected: true, running: true, release: GIVEN.release };
const share = {
  levels: Object.keys(LEVEL_RANK),
  requestId: { pattern: REQUEST_ID_PATTERN.source },
  messages: LOG_MESSAGES,
  p95BoundsMs: DURATION_BOUNDS_MS,
  // Each as the process that writes it in production, which this one is not.
  lines: {
    apiRequest: { ...lineOf(served, LOG_MESSAGES.request), service: "api" },
    apiRequestFailed: { ...lineOf(failed, LOG_MESSAGES.request), service: "api" },
    apiUnhandledError: { ...lineOf(failed, LOG_MESSAGES.unhandledError), service: "api" },
    jobOverdue: { ...lineOf(jobs, LOG_MESSAGES.jobOverdue), service: "worker" },
    jobBackOnSchedule: { ...lineOf(jobs, LOG_MESSAGES.jobBackOnSchedule), service: "worker" },
    jobFailed: { ...lineOf(jobs, LOG_MESSAGES.jobFailed), service: "worker" },
    accountEmailFailed: { ...lineOf(emails, LOG_MESSAGES.accountEmailFailed), service: "api" },
  },
  metrics: {
    api: apiMetrics({ connected: true, release: GIVEN.release, requests: tally.read() }),
    apiWithoutRequests: apiMetrics({
      connected: true,
      release: GIVEN.release,
      requests: requestTally().read(),
    }),
    workerOk: workerMetrics({
      ...worker,
      queue: { depth: 0, oldestAgeSeconds: null },
      overdue: [],
    }),
    workerDegraded: workerMetrics({
      ...worker,
      queue: { depth: 3, oldestAgeSeconds: 420 },
      overdue: [GIVEN.job],
    }),
  },
};

process.stdout.write(`${JSON.stringify(share)}\n`);
// The database's client holds the loop open.
process.exit(0);
