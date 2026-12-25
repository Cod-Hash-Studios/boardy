import type { ProposalField } from "@app/types";
import {
  type AiAdapter,
  type AiAdapterResult,
  type AiImmediateCapability,
  type AiPrompt,
  type AiText,
  type AiUsage,
  aiText,
} from "@app/types";
import {
  type AiFailure,
  type AiRefusal,
  type AiVendor,
  CAPABILITY_UNIT,
} from "@app/types/modules/ai/enums";
import { MINUTE, secondsOf } from "@app/utils/time";
import { attemptSignal, runningAttempt } from "../../common/job-context";
import { log } from "../../common/logger";
import { refuseInsideTransaction } from "../../common/transaction-scope";
import { env } from "../../config/env";
import { type Grant, type Tx, withTransaction } from "../../db/tenant";
import { AI_ADAPTERS, DEV_MODEL } from "./adapters";
import { groundedValues } from "./grounding";
import {
  AI_ENDPOINTS,
  AI_POLICY,
  type AiEndpoint,
  type AiPolicy,
  type AiPolicyLine,
  DEV_ENDPOINT,
  hostOf,
  policyLines,
} from "./policy";
import { AI_PRICES, type AiPrice, costOf, priceOf, settledCost } from "./prices";
import { type AnswerLanguage, systemInstructions } from "./prompts";
import {
  type ActionValues,
  committedThisMonth,
  deleteReservation,
  ensureBudget,
  insertAction,
  insertReservation,
  lockBudget,
  monthlyTotalRows,
  settleProposalRow,
} from "./queries";
import type { StreamedRequest } from "./streamed";
import type {
  AiAnswer,
  AiTask,
  MaterialOf,
  ProposalTask,
  StructuredTask,
  TextTask,
  TranscriptionTask,
} from "./tasks";

/**
 * The door every AI call goes through. Its gate runs in order:
 *
 * 1. no open transaction, and inside a job (except `ai.stream()`), so a vendor's wait holds no lock;
 * 2. the task's policy line;
 * 3. personal data only on a line that accepts it;
 * 4. the request's size against the line's bound;
 * 5. the budget, reserved in its own transaction that commits before the call;
 * 6. the call, under its deadline and bounds;
 * 7. the answer checked by code, then the action settled in one transaction.
 *
 * Every outcome is a ledger row. The door stores and logs nothing the model read or wrote.
 */

/** `userId` is `null` when no person asked. */
export interface AiCaller {
  grant: Grant;
  userId: string | null;
}

/** Raised before any vendor was called. */
export class AiRefused extends Error {
  override name = "AiRefused";
  readonly refusal: AiRefusal;
  constructor(refusal: AiRefusal) {
    super(`The AI action was refused: ${refusal}`);
    this.refusal = refusal;
  }
}

/** A job's give-up reads the failure back from the stored message. */
export const AI_FAILED = /The AI call failed: (\w+)/;

/** The job's retry policy decides what follows. */
export class AiFailed extends Error {
  override name = "AiFailed";
  readonly failure: AiFailure;
  readonly retryAfterMs: number | null;
  constructor(failure: AiFailure, retryAfterMs: number | null) {
    super(`The AI call failed: ${failure}`);
    this.failure = failure;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Each injectable, so a test points a task at the stand-in. */
export interface DoorDeps {
  policy: AiPolicy;
  endpoints: Record<string, AiEndpoint>;
  prices: readonly AiPrice[];
  adapters: Record<AiVendor, AiAdapter>;
  /** `AI_API_KEYS`. */
  keys: Record<string, string>;
  production: boolean;
}

export const DEFAULT_DEPS: DoorDeps = {
  policy: AI_POLICY,
  endpoints: AI_ENDPOINTS,
  prices: AI_PRICES,
  adapters: AI_ADAPTERS,
  keys: env.AI_API_KEYS,
  production: env.isProduction,
};

export const RESERVATION_MARGIN = MINUTE;

/** In UTF-8 bytes. */
function bytesOf({ instructions, material }: AiPrompt): number {
  const encoder = new TextEncoder();
  return material.reduce(
    (total, piece) => total + encoder.encode(piece).byteLength,
    encoder.encode(instructions).byteLength,
  );
}

/** Tells two answers apart without keeping either. */
export function hashOf(value: unknown): string {
  return new Bun.CryptoHasher("sha256").update(JSON.stringify(value)).digest("hex");
}

/** The dev stand-in when the endpoint has no key, outside production. */
export interface Route {
  endpointName: string;
  endpoint: AiEndpoint;
  apiKey: string;
  model: string;
}

function routeOf(line: AiPolicyLine, deps: DoorDeps): Route | null {
  const endpoint = deps.endpoints[line.endpoint];
  if (!endpoint) return null;
  if (endpoint.vendor === "dev")
    return { endpointName: line.endpoint, endpoint, apiKey: "", model: line.model };
  const apiKey = deps.keys[line.endpoint];
  if (apiKey) return { endpointName: line.endpoint, endpoint, apiKey, model: line.model };
  if (deps.production) return null;
  const dev = deps.endpoints[DEV_ENDPOINT] ?? AI_ENDPOINTS.dev;
  return { endpointName: DEV_ENDPOINT, endpoint: dev, apiKey: "", model: DEV_MODEL };
}

export interface Admitted {
  line: AiPolicyLine;
  route: Route;
  vendor: AiVendor;
  base: Omit<ActionValues, "outcome">;
  where: Pick<ActionValues, "vendor" | "host" | "modelAsked" | "priceVersion">;
  price: AiPrice | null;
  /** Settles a call whose usage stayed unknown (`settledCost()`). */
  reservedMicros: number;
  actionOf: { actionKey: string; policyVersion: number; promptVersion: number };
}

/**
 * The gate's steps 1 to 5, for any capability. `inReservation` writes what must exist exactly when
 * the reservation does, such as a long run's row.
 */
export async function admit(
  deps: DoorDeps,
  task: Pick<AiTask | TranscriptionTask, "name" | "capability" | "personalData" | "prompt">,
  caller: AiCaller,
  size: {
    bytes: number;
    estimate: (line: AiPolicyLine) => AiUsage;
    reserveMs: (line: AiPolicyLine) => number;
  },
  inReservation?: (admitted: Admitted, tx: Tx) => Promise<void>,
  onRefused?: (
    refusal: AiRefusal,
    action: { actionKey: string; policyVersion: number; promptVersion: number },
    tx: Tx,
  ) => Promise<void>,
  /** Set only by `ai.stream()`, the one path that runs outside a job. */
  streamedFor?: StreamedRequest,
): Promise<Admitted> {
  // A vendor's wait inside a transaction would hold its connection and locks.
  refuseInsideTransaction(`The AI task ${task.name}`);
  const attempt = runningAttempt();
  if (!attempt && !streamedFor)
    throw new Error(`The AI task ${task.name} was called outside a job: run it as one (aiJob()).`);
  const line = policyLines(deps.policy)[task.name];
  const base: Omit<ActionValues, "outcome"> = {
    actorUserId: caller.userId,
    job: attempt?.job ?? null,
    task: task.name,
    capability: task.capability,
    policyVersion: deps.policy.version,
    promptVersion: task.prompt.version,
    unit: CAPABILITY_UNIT[task.capability],
    currency: deps.policy.currency,
    // Ties the action to the job's log lines, or to the streamed request.
    traceId: attempt ? `${attempt.jobId}:${attempt.attempt}` : (streamedFor?.requestId ?? null),
    // Per action, since two calls of one attempt are two billed actions.
    idempotencyKey: crypto.randomUUID(),
  };
  if (!line) {
    // Only a hand-made policy can miss a line, since the type requires one.
    log.error("an AI task has no policy line", { task: task.name });
    await insertAction(caller.grant, {
      ...base,
      vendor: "dev",
      outcome: "failed",
      failure: "unavailable",
    });
    throw new AiFailed("unavailable", null);
  }
  const actionOf = {
    actionKey: base.idempotencyKey,
    policyVersion: base.policyVersion,
    promptVersion: base.promptVersion,
  };
  const refuse = async (refusal: AiRefusal, where: Partial<ActionValues> = {}): Promise<never> => {
    await withTransaction(async (tx) => {
      await insertAction(caller.grant, { ...base, ...where, outcome: "refused", refusal }, tx);
      await onRefused?.(refusal, actionOf, tx);
    });
    throw new AiRefused(refusal);
  };

  const route = routeOf(line, deps);
  const where = {
    vendor: route?.endpoint.vendor ?? deps.endpoints[line.endpoint]?.vendor ?? null,
    host: route ? hostOf(route.endpoint) : null,
    modelAsked: route?.model ?? line.model,
  };
  if (task.personalData && !line.acceptsPersonalData) return refuse("personal_data", where);
  if (size.bytes > line.limits.maxInputBytes) return refuse("too_large", where);
  if (!route || !where.vendor) {
    // Only reachable on the end-to-end stack, since the boot check refuses a missing key otherwise.
    log.error("an AI endpoint has no key", { task: task.name, endpoint: line.endpoint });
    await insertAction(caller.grant, {
      ...base,
      ...where,
      vendor: where.vendor ?? "dev",
      outcome: "failed",
      failure: "unavailable",
    });
    throw new AiFailed("unavailable", null);
  }
  const price = priceOf(route.endpointName, route.model, deps.prices);
  const estimate = costOf(price, size.estimate(line));
  const admitted: Admitted = {
    line,
    route,
    vendor: where.vendor,
    base,
    where: { ...where, priceVersion: price?.version ?? null },
    price,
    reservedMicros: estimate,
    actionOf,
  };

  // Each call locks the budget row, so two that together pass the month cannot both pass.
  const reserved = await withTransaction(async (tx) => {
    await ensureBudget(caller.grant, tx);
    const budget = await lockBudget(caller.grant, tx);
    // Read at each call, so a changed default applies at once.
    const limit = budget?.monthlyLimitMicros ?? deps.policy.monthlyBudgetMicros;
    const committed = await committedThisMonth(caller.grant, tx);
    if (!budget || committed + estimate > limit) return false;
    await insertReservation(
      caller.grant,
      {
        ...base,
        ...admitted.where,
        amountMicros: estimate,
        inMicrosPerMillion: price?.inMicrosPerMillion ?? null,
        outMicrosPerMillion: price?.outMicrosPerMillion ?? null,
      },
      secondsOf(size.reserveMs(line) + RESERVATION_MARGIN),
      tx,
    );
    await inReservation?.(admitted, tx);
    return true;
  });
  if (!reserved) return refuse("over_budget", where);
  return admitted;
}

async function act<C extends AiImmediateCapability, R>(
  deps: DoorDeps,
  task: AiTask,
  caller: AiCaller,
  request: AiPrompt,
  call: (
    adapter: AiAdapter,
    route: Route,
    line: AiPolicyLine,
  ) => Promise<AiAdapterResult<C>> | null,
  read: (
    result: Extract<AiAdapterResult<C>, { ok: true }>,
  ) => { ok: true; value: R; declined: string | null } | { ok: false; failure: "off_schema" },
  /** Runs in the ledger row's transaction, for example to settle a proposal. Not called on failure. */
  onSettled?: (
    outcome: { kind: "answered"; value: R } | { kind: "declined" | "refused"; reason: string },
    action: { actionKey: string; policyVersion: number; promptVersion: number },
    tx: Tx,
  ) => Promise<void>,
  streamedFor?: StreamedRequest,
): Promise<R> {
  const bytes = bytesOf(request);
  const admitted = await admit(
    deps,
    task,
    caller,
    {
      bytes,
      estimate: (line) => ({ in: bytes, out: line.limits.maxOutput }),
      reserveMs: (line) => line.limits.deadlineMs,
    },
    undefined,
    (refusal, action, tx) =>
      onSettled?.({ kind: "refused", reason: refusal }, action, tx) ?? Promise.resolve(),
    streamedFor,
  );
  const { line, route, base, actionOf } = admitted;
  const where = { ...admitted.where, vendor: admitted.vendor };
  const price = admitted.price;
  const priced = { priceVersion: admitted.where.priceVersion };

  const started = performance.now();
  const adapter = deps.adapters[where.vendor];
  const result: AiAdapterResult<C> = (await call(adapter, route, line)) ?? {
    ok: false,
    failure: "refused",
    retryAfterMs: null,
    usage: null,
  };
  const latencyMs = Math.round(performance.now() - started);
  const usage: AiUsage = result.usage ?? { in: 0, out: 0 };
  const spent = {
    ...base,
    ...where,
    ...priced,
    unitsIn: usage.in,
    unitsOut: usage.out,
    costMicros: settledCost(
      price,
      { usage: result.usage, mayHaveBilled: result.ok || result.mayHaveBilled === true },
      admitted.reservedMicros,
    ),
    latencyMs,
  };
  const settle = async (
    values: ActionValues,
    outcome?: Parameters<NonNullable<typeof onSettled>>[0],
  ) => {
    await withTransaction(async (tx) => {
      await deleteReservation(caller.grant, base.idempotencyKey, tx);
      await insertAction(caller.grant, values, tx);
      if (outcome) await onSettled?.(outcome, actionOf, tx);
    });
  };

  if (!result.ok) {
    await settle({ ...spent, outcome: "failed", failure: result.failure });
    throw new AiFailed(result.failure, result.retryAfterMs);
  }
  const answered = read(result as Extract<AiAdapterResult<C>, { ok: true }>);
  if (!answered.ok) {
    // No repair loop: the job's retry policy decides whether to ask again.
    await settle({
      ...spent,
      outcome: "failed",
      failure: answered.failure,
      modelAnswered: result.modelAnswered,
    });
    throw new AiFailed(answered.failure, null);
  }
  await settle(
    {
      ...spent,
      modelAnswered: result.modelAnswered,
      ...(answered.declined === null
        ? { outcome: "answered", outputHash: hashOf(answered.value) }
        : { outcome: "declined", declined: answered.declined }),
    },
    answered.declined === null
      ? { kind: "answered", value: answered.value }
      : { kind: "declined", reason: answered.declined },
  );
  return answered.value;
}

interface DoorCall<T> {
  task: T;
  caller: AiCaller;
  input: {
    material: MaterialOf<T>;
    language: AnswerLanguage;
  };
}

/** A field the task does not declare is refused here as well as by the type. */
function promptOf(
  task: AiTask,
  input: { material: Readonly<Record<string, string>>; language: AnswerLanguage },
  sources = false,
): AiPrompt {
  const fields = Object.keys(input.material);
  const extra = fields.filter((field) => !task.sends.includes(field));
  const missing = task.sends.filter((field) => !(field in input.material));
  if (extra.length > 0 || missing.length > 0)
    throw new Error(
      `The AI task ${task.name} sends ${task.sends.join(", ")}; it was handed ${fields.join(", ") || "nothing"}.`,
    );
  const instructions = systemInstructions(task.prompt, {
    declines: task.declines,
    language: input.language,
    sources,
  });
  return { instructions, material: task.sends.map((field) => input.material[field] ?? "") };
}

export function createAiDoor(deps: DoorDeps = DEFAULT_DEPS) {
  const limitsOf = (line: AiPolicyLine) => ({
    maxOutput: line.limits.maxOutput,
    answerBytes: line.limits.answerBytes,
    deadlineMs: line.limits.deadlineMs,
  });
  const answerTo = async <T, D extends string, F extends string>(
    { task, caller, input }: DoorCall<StructuredTask<T, D, F>>,
    sources = false,
    onSettled?: Parameters<typeof act<"structured", AiAnswer<T, D>>>[6],
  ) => {
    const request = promptOf(task, input, sources);
    return act<"structured", AiAnswer<T, D>>(
      deps,
      task,
      caller,
      request,
      (adapter, route, line) =>
        adapter.structured?.({
          endpoint: {
            baseUrl: "baseUrl" in route.endpoint ? route.endpoint.baseUrl : "",
            apiKey: route.apiKey,
          },
          model: route.model,
          request: { ...request, schema: task.schema, schemaName: task.schemaName },
          limits: limitsOf(line),
          settings: line.settings,
          signal: attemptSignal(),
        }) ?? null,
      (result) => {
        const read = task.read(result.answer.value);
        if (!read.ok) return { ok: false, failure: "off_schema" };
        return {
          ok: true,
          value: read.value,
          declined: "declined" in read.value ? read.value.declined : null,
        };
      },
      onSettled,
    );
  };
  return {
    /** Branded `AiText`, so unbranding it is a deliberate act. */
    text: async <F extends string>({
      task,
      caller,
      input,
    }: DoorCall<TextTask<F>>): Promise<{ answer: AiText }> => {
      const request = promptOf(task, input);
      return act<"text", { answer: AiText }>(
        deps,
        task,
        caller,
        request,
        (adapter, route, line) =>
          adapter.text?.({
            endpoint: {
              baseUrl: "baseUrl" in route.endpoint ? route.endpoint.baseUrl : "",
              apiKey: route.apiKey,
            },
            model: route.model,
            request,
            limits: limitsOf(line),
            settings: line.settings,
            signal: attemptSignal(),
          }) ?? null,
        (result) => ({ ok: true, value: { answer: aiText(result.answer.text) }, declined: null }),
      );
    },
    /**
     * The one path outside a job, for interactive drafting only. A vendor that cannot stream sends
     * its whole answer as one part.
     */
    stream: async <F extends string>({
      task,
      caller,
      input,
      request,
      onPart,
    }: DoorCall<TextTask<F>> & {
      request: StreamedRequest;
      onPart: (text: AiText) => void;
    }): Promise<{ answer: AiText }> => {
      const prompt = promptOf(task, input);
      const part = (text: string) => onPart(aiText(text));
      return act<"text", { answer: AiText }>(
        deps,
        task,
        caller,
        prompt,
        (adapter, route, line) => {
          const call = {
            endpoint: {
              baseUrl: "baseUrl" in route.endpoint ? route.endpoint.baseUrl : "",
              apiKey: route.apiKey,
            },
            model: route.model,
            request: prompt,
            limits: limitsOf(line),
            settings: line.settings,
            signal: request.signal,
          };
          if (adapter.textStream) return adapter.textStream(call, part);
          return (
            adapter.text?.(call).then((result) => {
              if (result.ok) part(result.answer.text);
              return result;
            }) ?? null
          );
        },
        (result) => ({ ok: true, value: { answer: aiText(result.answer.text) }, declined: null }),
        undefined,
        request,
      );
    },
    structured: <T, D extends string, F extends string>(
      call: DoorCall<StructuredTask<T, D, F> & { capability: "structured" }>,
    ): Promise<AiAnswer<T, D>> => answerTo(call),
    /**
     * Writes the values to the proposal, never to the row they would change. A failure leaves the
     * proposal requested, for the job's retries.
     */
    propose: async <Fs extends Record<string, ProposalField>, D extends string, F extends string>(
      call: DoorCall<ProposalTask<Fs, D, F>> & {
        proposal: { id: string; subjectRevision: number };
      },
    ): Promise<{ status: "proposed" | "declined" }> => {
      const { task, caller, input, proposal } = call;
      const answered = await answerTo({ task, caller, input }, true, (outcome, action, tx) =>
        settleProposalRow(
          caller.grant,
          proposal.id,
          outcome.kind === "answered" && "answer" in outcome.value
            ? {
                status: "proposed",
                values: groundedValues(
                  task.proposal,
                  outcome.value.answer as Record<
                    string,
                    { value: string | string[]; quote: string }
                  >,
                  input.material,
                  task.sends,
                ),
                ...action,
                subjectRevision: proposal.subjectRevision,
              }
            : {
                status: outcome.kind === "refused" ? "refused" : "declined",
                reason:
                  outcome.kind === "answered" && "declined" in outcome.value
                    ? outcome.value.declined
                    : "reason" in outcome
                      ? outcome.reason
                      : "declined",
                ...action,
                subjectRevision: proposal.subjectRevision,
              },
          tx,
        ),
      );
      return "declined" in answered ? { status: "declined" } : { status: "proposed" };
    },
    /** Maps the key the model named back to its value. */
    choice: <V, D extends string, F extends string>(
      call: DoorCall<StructuredTask<V, D, F> & { capability: "choice" }>,
    ): Promise<AiAnswer<V, D>> => answerTo(call),
  };
}

export type AiDoor = ReturnType<typeof createAiDoor>;

/** @public The door's (`index.ts`). */
export const ai: AiDoor = createAiDoor();

export function aiMonthlyTotals(grant: Grant) {
  return monthlyTotalRows(grant);
}
