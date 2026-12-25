import type {
  AiAnswers,
  AiCheckResult,
  AiLongRun,
  AiLongRunCapability,
  AiRunCall,
  AiUsage,
} from "@app/types";
import type { AiFailure, AiVendor } from "@app/types/modules/ai/enums";
import { sameInConstantTime } from "@app/utils/secrets";
import { MINUTE, SECOND, secondsOf } from "@app/utils/time";
import { defineHook } from "../../common/hooks";
import { attemptSignal } from "../../common/job-context";
import { log } from "../../common/logger";
import { reportError } from "../../common/observability";
import {
  deleteOutside,
  gaveUpOutside,
  type KeptOutside,
  type OutsideDeletionRule,
  type OutsideOutcome,
  warnKeptOutside,
} from "../../common/outside-deletion";
import { mac } from "../../common/signatures";
import { env } from "../../config/env";
import { drain } from "../../db/batch";
import { type Grant, type Tx, withTransaction } from "../../db/tenant";
import { type AI_POLICY, type AiPolicyLine, policyLines } from "./policy";
import { settledCost } from "./prices";
import {
  abandonDiscards,
  claimDueRuns,
  deferRun,
  deleteReservation,
  deleteRun,
  findRun,
  insertAction,
  insertRun,
  lockRun,
  markDiscarded,
  markRunning,
  markSettled,
  type RunRow,
  reservationOf,
  runOfCallback,
  runPastDeadline,
} from "./queries";
import {
  type AiCaller,
  AiFailed,
  admit,
  DEFAULT_DEPS,
  type DoorDeps,
  hashOf,
  RESERVATION_MARGIN,
} from "./service";
import type { TranscriptionTask } from "./tasks";

/**
 * Long runs, such as a batch transcription.
 *
 * - A vendor refusal deletes the row, so a retry starts afresh. A start with no answer may still be
 *   held by the vendor, so it fails `timeout` at the reserved cost.
 * - A callback and the poller both end a run, so a missing callback or a restarted worker is fine.
 */

export type AiRunOutcome<C extends AiLongRunCapability> =
  | { answered: AiAnswers[C] }
  | { failed: AiFailure };

/** Runs in the transaction that settles the run. */
export type AiRunSettler = (
  grant: Grant,
  subjectId: string,
  outcome: AiRunOutcome<"transcription">,
  tx: Tx,
) => Promise<void>;

type Lines = typeof AI_POLICY.tasks;

export type AiRunTaskName = {
  [K in keyof Lines]: Lines[K] extends { capability: AiLongRunCapability } ? K : never;
}[keyof Lines];

/**
 * Filled in `src/hooks.ts`, so a run ends in its module whichever process checks it. A long-run task
 * without a settler does not compile.
 */
export const aiRunSettlers = defineHook<Record<AiRunTaskName, AiRunSettler>>("ai.runSettlers");

/** A vendor without a path is polled alone. */
export const CALLBACK_PATHS: Partial<Record<AiVendor, string>> = {
  assemblyai: "/api/v1/webhooks/assemblyai",
};

/** Each injectable for a test. */
export interface RunDeps extends DoorDeps {
  /**
   * `origin` is `null` where no vendor reaches the API: runs are then polled alone, though callbacks
   * still read. Without a secret, no callback is read.
   */
  callback: { origin: string | null; secret: string } | null;
  settlers: () => Record<string, AiRunSettler>;
}

const DEFAULT_RUN_DEPS: RunDeps = {
  ...DEFAULT_DEPS,
  callback: env.AI_WEBHOOK_SECRET
    ? { origin: env.aiCallbackOrigin, secret: env.AI_WEBHOOK_SECRET }
    : null,
  settlers: () => aiRunSettlers.get(),
};

/**
 * The reservation outlives this by `RESERVATION_MARGIN`, so the poller settles a run before the
 * cleanup records it as abandoned.
 */
function runSecondsOf(line: AiPolicyLine): number {
  return Math.ceil(secondsOf(line.limits.runDeadlineMs ?? line.limits.deadlineMs));
}

const POLL_BATCH = 50;
const POLL_BATCHES = 10;
const CLAIM_LEASE_SECONDS = secondsOf(5 * MINUTE);
const FIRST_CHECK_MS = 30 * SECOND;
const MAX_CHECK_MS = 10 * MINUTE;

/** Backs off to `MAX_CHECK_MS`, or uses it outright when a callback will come and the check is a backstop. */
export function nextCheckSeconds(
  checks: number,
  calledBack: boolean,
  waitMs: number | null = null,
) {
  const backoff = calledBack
    ? MAX_CHECK_MS
    : Math.min(FIRST_CHECK_MS * 2 ** Math.min(checks, 16), MAX_CHECK_MS);
  return secondsOf(Math.max(backoff, waitMs ?? 0));
}

/** Asked to be forgotten until the vendor confirms, within `DISCARD_WINDOW_DAYS`. */
const VENDOR_COPY: OutsideDeletionRule = { what: "a vendor's copy of a run" };

export function callbackToken(secret: string, runId: string): string {
  return `${runId}.${mac(secret, `ai-run:${runId}`).toString("base64url")}`;
}

export function runOfToken(secret: string, token: string): string | null {
  const [runId, mac, extra] = token.split(".");
  if (!runId || !mac || extra !== undefined) return null;
  return sameInConstantTime(token, callbackToken(secret, runId)) ? runId : null;
}

function runCallOf(deps: RunDeps, run: RunRow): AiRunCall | null {
  const endpoint = deps.endpoints[run.endpoint];
  const vendorJobId = run.vendorJobId;
  const line = lineOfRun(deps, run);
  if (!endpoint || vendorJobId === null || !line) return null;
  const apiKey = endpoint.vendor === "dev" ? "" : deps.keys[run.endpoint];
  if (apiKey === undefined) return null;
  return {
    endpoint: { baseUrl: "baseUrl" in endpoint ? endpoint.baseUrl : "", apiKey },
    model: run.model,
    vendorJobId,
    limits: line,
    signal: attemptSignal(),
  };
}

/** From the task's line as it stands now. */
function lineOfRun(deps: RunDeps, run: RunRow) {
  const line = policyLines(deps.policy)[run.task];
  return line
    ? {
        maxOutput: line.limits.maxOutput,
        answerBytes: line.limits.answerBytes,
        deadlineMs: line.limits.deadlineMs,
      }
    : null;
}

function longRunOf(deps: RunDeps, vendor: AiVendor): AiLongRun<"transcription"> | undefined {
  return deps.adapters[vendor].transcription;
}

/**
 * Once, in one transaction with the row locked. If the cleanup already recorded the action, that
 * ledger row stays, but the outcome still reaches the settler.
 */
async function settle(
  deps: RunDeps,
  grant: Grant,
  runId: string,
  outcome: AiRunOutcome<"transcription">,
  spent: { usage: AiUsage | null; modelAnswered: string | null; reservedCost: boolean },
): Promise<RunRow | null> {
  return withTransaction(async (tx) => {
    const run = await lockRun(grant, runId, tx);
    if (!run || run.status === "settled") return null;
    const settler = deps.settlers()[run.task];
    if (!settler) throw new Error(`The long-run task ${run.task} has no settler (src/hooks.ts).`);
    const reservation = await reservationOf(grant, run.idempotencyKey, tx);
    if (reservation) {
      const {
        id: _id,
        createdAt: _at,
        expiresAt: _end,
        amountMicros,
        inMicrosPerMillion,
        outMicrosPerMillion,
        ...action
      } = reservation;
      const usage = spent.usage ?? { in: 0, out: 0 };
      // Priced at the reserved rates, since a price changed mid-run is gone from `AI_PRICES`.
      const price =
        inMicrosPerMillion === null || outMicrosPerMillion === null
          ? null
          : { inMicrosPerMillion, outMicrosPerMillion };
      const costMicros = settledCost(
        price,
        { usage: spent.reservedCost ? null : usage, mayHaveBilled: spent.reservedCost },
        amountMicros,
      );
      await deleteReservation(grant, run.idempotencyKey, tx);
      await insertAction(
        grant,
        {
          ...action,
          unitsIn: usage.in,
          unitsOut: usage.out,
          costMicros,
          // No latency is measured across two hosts' clocks.
          latencyMs: null,
          ...("answered" in outcome
            ? {
                outcome: "answered" as const,
                modelAnswered: spent.modelAnswered ?? run.model,
                outputHash: hashOf(outcome.answered),
              }
            : {
                outcome: "failed" as const,
                failure: outcome.failed,
                modelAnswered: spent.modelAnswered,
              }),
        },
        tx,
      );
    }
    await markSettled(grant, runId, tx);
    await settler(grant, run.subjectId, outcome, tx);
    return run;
  });
}

/** Until the vendor confirms, the discard stays due and the poller asks again. */
async function discard(deps: RunDeps, grant: Grant, run: RunRow): Promise<OutsideOutcome | null> {
  if (run.vendorJobId === null || run.discardedAt !== null) return null;
  const call = runCallOf(deps, run);
  const adapter = longRunOf(deps, run.vendor);
  if (!call || !adapter) return null;
  return deleteOutside(
    VENDOR_COPY,
    {
      remove: async () => ((await adapter.discard(call)) ? "confirmed" : { failure: "kept" }),
      confirmed: () => withTransaction((tx) => markDiscarded(grant, run.id, tx)),
    },
    run,
    { task: run.task },
  );
}

export function createAiRunDoor(deps: RunDeps = DEFAULT_RUN_DEPS) {
  /** Only a poll passes `kept`, so it warns once. Other checks leave the run due for the next poll. */
  async function discardOf(grant: Grant, run: RunRow, kept?: KeptOutside): Promise<void> {
    const outcome = await discard(deps, grant, run);
    if (kept && outcome?.status === "kept") {
      kept.count++;
      kept.failure = outcome.failure;
    }
  }

  async function checkRun(grant: Grant, runId: string, kept?: KeptOutside): Promise<void> {
    const run = await withTransaction((tx) => lockRun(grant, runId, tx));
    if (!run) return;
    if (run.status === "settled") {
      await discardOf(grant, run, kept);
      return;
    }
    const lost = { usage: null, modelAnswered: null, reservedCost: true };
    // The vendor may still hold and bill the job, so it fails at the reserved cost.
    if (await runPastDeadline(grant, run.id)) {
      const settled = await settle(deps, grant, run.id, { failed: "timeout" }, lost);
      if (settled) await discardOf(grant, settled, kept);
      return;
    }
    if (run.status === "submitting") return;
    const call = runCallOf(deps, run);
    const adapter = longRunOf(deps, run.vendor);
    if (!call || !adapter) {
      // The endpoint or key was removed since the start: a configuration fault.
      log.error("a long run's endpoint has no key", { task: run.task, endpoint: run.endpoint });
      await withTransaction((tx) =>
        deferRun(grant, run.id, nextCheckSeconds(run.checks, Boolean(deps.callback?.origin)), tx),
      );
      return;
    }
    const result: AiCheckResult<"transcription"> = await adapter.check(call);
    if (result.ok && result.state === "done") {
      // The adapter cut the audio at the line's bound, so the rest is unheard.
      if (result.answer.durationSeconds > call.limits.maxOutput)
        log.warn("a run's audio ran past its line's bound, cut there", {
          task: run.task,
          seconds: result.answer.durationSeconds,
          bound: call.limits.maxOutput,
        });
      const settled = await settle(
        deps,
        grant,
        run.id,
        { answered: result.answer },
        { usage: result.usage, modelAnswered: result.modelAnswered, reservedCost: false },
      );
      if (settled) await discardOf(grant, settled, kept);
      return;
    }
    if (!result.ok && result.final) {
      const settled = await settle(
        deps,
        grant,
        run.id,
        { failed: result.failure },
        { usage: result.usage, modelAnswered: null, reservedCost: false },
      );
      if (settled) await discardOf(grant, settled, kept);
      return;
    }
    const wait = result.ok ? null : result.retryAfterMs;
    await withTransaction((tx) =>
      deferRun(
        grant,
        run.id,
        nextCheckSeconds(run.checks, Boolean(deps.callback?.origin), wait),
        tx,
      ),
    );
  }

  return {
    transcription: {
      /**
       * The signed URL in `input.audio.url` must outlive the vendor's queue. A run started before is
       * left to its checks. The gate throws `AiRefused`, and a vendor refusal throws `AiFailed`.
       */
      async start(call: {
        task: TranscriptionTask;
        caller: AiCaller;
        subjectId: string;
        input: {
          audio: { url: string; bytes: number; mediaType: string };
          language: string | null;
        };
      }): Promise<"started" | "started_before"> {
        const { task, caller, subjectId, input } = call;
        const before = await findRun(caller.grant, task.name, subjectId);
        if (before) {
          if (before.status === "submitting") await checkRun(caller.grant, before.id);
          return "started_before";
        }
        let runId = "";
        const admitted = await admit(
          deps,
          task,
          caller,
          {
            bytes: input.audio.bytes,
            // Reserves the longest audio the line allows, then settles at what was billed.
            estimate: (line) => ({ in: line.limits.maxOutput, out: 0 }),
            reserveMs: (line) => line.limits.runDeadlineMs ?? line.limits.deadlineMs,
          },
          async ({ route, vendor, base, line }, tx) => {
            runId = await insertRun(
              caller.grant,
              {
                task: task.name,
                subjectId,
                vendor,
                endpoint: route.endpointName,
                model: route.model,
                idempotencyKey: base.idempotencyKey,
                runSeconds: runSecondsOf(line),
              },
              Math.min(secondsOf(line.limits.deadlineMs + RESERVATION_MARGIN), runSecondsOf(line)),
              tx,
            );
          },
        );
        const { route, vendor, line, base } = admitted;
        const adapter = longRunOf(deps, vendor);
        const path = CALLBACK_PATHS[vendor];
        const origin = deps.callback?.origin ?? null;
        const result = adapter
          ? await adapter.start({
              endpoint: {
                baseUrl: "baseUrl" in route.endpoint ? route.endpoint.baseUrl : "",
                apiKey: route.apiKey,
              },
              model: route.model,
              request: {
                audioUrl: input.audio.url,
                mediaType: input.audio.mediaType,
                language: input.language,
                callback:
                  deps.callback && origin && path
                    ? {
                        url: `${origin}${path}`,
                        token: callbackToken(deps.callback.secret, runId),
                      }
                    : null,
              },
              limits: {
                maxOutput: line.limits.maxOutput,
                answerBytes: line.limits.answerBytes,
                deadlineMs: line.limits.deadlineMs,
              },
              settings: line.settings,
              signal: attemptSignal(),
            })
          : ({ ok: false, failure: "refused", retryAfterMs: null, submitted: "no" } as const);
        if (result.ok) {
          await withTransaction((tx) =>
            markRunning(
              caller.grant,
              runId,
              result.vendorJobId,
              nextCheckSeconds(0, origin !== null && path !== undefined),
              tx,
            ),
          );
          return "started";
        }
        if (result.submitted === "no")
          await withTransaction(async (tx) => {
            await deleteReservation(caller.grant, base.idempotencyKey, tx);
            await insertAction(
              caller.grant,
              { ...base, ...admitted.where, vendor, outcome: "failed", failure: result.failure },
              tx,
            );
            await deleteRun(caller.grant, runId, tx);
          });
        // Otherwise the vendor may hold it, and the next check settles it at the reserved cost.
        throw new AiFailed(result.failure, result.retryAfterMs);
      },
    },

    checkRun,

    /** A check that throws is reported, and the run is checked again once its lease lapses. */
    async pollDueRuns(): Promise<number> {
      for (const run of await abandonDiscards())
        gaveUpOutside(VENDOR_COPY, { task: run.task, runId: run.id });
      // A claimed run is leased, so the next batch reads the runs after it.
      const kept: KeptOutside = { count: 0, failure: null };
      const { read } = await drain({
        label: "long runs due",
        consumes: true,
        batchSize: POLL_BATCH,
        maxBatches: POLL_BATCHES,
        page: () => withTransaction((tx) => claimDueRuns(POLL_BATCH, CLAIM_LEASE_SECONDS, tx)),
        each: async ({ id, grant }) => {
          try {
            await checkRun(grant, id, kept);
          } catch (error) {
            reportError("a long run's check failed", error, {
              organizationId: grant.organizationId,
              job: "ai-runs",
            });
          }
        },
      });
      warnKeptOutside(VENDOR_COPY, kept);
      return read;
    },

    /** The body is trusted only to say the run may have ended, so it just enqueues a check. */
    async receiveRunCallback(
      vendor: AiVendor,
      body: string,
      headers: Headers,
      enqueueCheck: (grant: Grant, runId: string) => Promise<void>,
    ): Promise<"accepted" | "unsigned"> {
      const adapter = longRunOf(deps, vendor);
      const named = adapter?.callbackOf(body, headers);
      if (!deps.callback || !named) return "unsigned";
      const runId = runOfToken(deps.callback.secret, named.token);
      if (!runId) return "unsigned";
      const run = await runOfCallback(runId);
      // Removed since by the cleanup or a purge: acknowledge and do nothing.
      if (!run) return "accepted";
      if (
        run.vendor !== vendor ||
        (run.vendorJobId !== null && run.vendorJobId !== named.vendorJobId)
      )
        return "unsigned";
      if (run.status === "submitting")
        // The start got no answer, yet the vendor holds the job, so adopt its id.
        await withTransaction((tx) => markRunning(run.grant, run.id, named.vendorJobId, 0, tx));
      if (run.status !== "settled") await enqueueCheck(run.grant, run.id);
      return "accepted";
    },
  };
}

export type AiRunDoor = ReturnType<typeof createAiRunDoor>;

export const aiRunDoor: AiRunDoor = createAiRunDoor();
