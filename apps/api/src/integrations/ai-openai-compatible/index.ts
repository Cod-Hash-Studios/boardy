import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  APICallError,
  type JSONSchema7,
  type LanguageModelV4CallOptions,
  type LanguageModelV4Prompt,
  type LanguageModelV4Usage,
} from "@ai-sdk/provider";
import type { AiAdapter, AiAdapterCall, AiAdapterResult, AiPrompt, AiUsage } from "@app/types";
import type { AiFailure } from "@app/types/modules/ai/enums";
import {
  deadline,
  fetchWithin,
  OversizedAnswer,
  readAtMost,
  retryAfterMs,
  UnansweredError,
} from "../../common/outbound";

/**
 * The adapter for every vendor that speaks OpenAI's chat completions, on the AI SDK's
 * OpenAI-compatible provider.
 *
 * It calls `doGenerate` rather than `generateText`, because the door parses the answer itself.
 * That keeps malformed JSON and JSON the schema refuses as two distinct failures.
 *
 * A vendor's error body may echo the prompt, so only an `AI_FAILURES` value leaves this file.
 */

/**
 * Sends through `fetchWithin()`. A streamed call reads only the headers here, and `streamed()`
 * bounds the body itself.
 */
function modelOf<C extends "text" | "structured">(call: AiAdapterCall<C>, streamed = false) {
  const provider = createOpenAICompatible({
    name: "openai-compatible",
    baseURL: call.endpoint.baseUrl,
    apiKey: call.endpoint.apiKey,
    supportsStructuredOutputs: true,
    // A stream reports its usage only when asked (`stream_options.include_usage`).
    includeUsage: streamed,
    // The provider calls only the function; Bun's `fetch` type adds `preconnect`.
    fetch: ((input: string | URL | Request, init?: RequestInit) =>
      fetchWithin(
        call.limits.deadlineMs,
        input,
        init,
        streamed ? (response: Response) => response : readAtMost(call.limits.answerBytes),
      )) as typeof globalThis.fetch,
  });
  return provider.chatModel(call.model);
}

/** Each piece of material goes in its own user message. */
function promptOf({ instructions, material }: AiPrompt): LanguageModelV4Prompt {
  return [
    { role: "system", content: instructions },
    ...material.map((text) => ({
      role: "user" as const,
      content: [{ type: "text" as const, text }],
    })),
  ];
}

function causes(error: unknown): unknown[] {
  const chain: unknown[] = [];
  for (let next = error; next !== undefined && chain.length < 8; ) {
    chain.push(next);
    next = next instanceof Error ? next.cause : undefined;
  }
  return chain;
}

export function failureOf(error: unknown): { failure: AiFailure; retryAfterMs: number | null } {
  const of = (failure: AiFailure, wait: number | null = null) => ({ failure, retryAfterMs: wait });
  for (const cause of causes(error)) {
    if (cause instanceof OversizedAnswer) return of("oversized");
    if (cause instanceof UnansweredError)
      return of(cause.reason === "network" ? "unavailable" : "timeout");
  }
  if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))
    return of("timeout");
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    if (status === undefined) return of("unavailable");
    if (status === 429) return of("throttled", retryAfterMs(error.responseHeaders));
    if (status === 408 || status === 504) return of("timeout");
    if (status === 413) return of("oversized");
    if (status >= 500) return of("unavailable");
    if (status >= 400) return of("refused");
    // A success whose body the provider could not read.
    return of("malformed");
  }
  if (error instanceof Error && error.name === "AI_InvalidResponseDataError")
    return of("malformed");
  return of("failed");
}

async function complete<C extends "text" | "structured">(
  call: AiAdapterCall<C>,
  responseFormat: LanguageModelV4CallOptions["responseFormat"],
): Promise<
  | { ok: true; text: string; usage: AiUsage | null; modelAnswered: string }
  | Extract<AiAdapterResult<C>, { ok: false }>
> {
  try {
    const result = await modelOf(call).doGenerate({
      prompt: promptOf(call.request),
      maxOutputTokens: call.limits.maxOutput,
      ...(call.settings.temperature === null ? {} : { temperature: call.settings.temperature }),
      responseFormat,
      abortSignal: call.signal,
    });
    const usage = usageOf(result.usage);
    // A cut-off or filtered answer is incomplete, though the vendor billed it.
    if (result.finishReason.unified === "length")
      return { ok: false, failure: "oversized", retryAfterMs: null, usage, mayHaveBilled: true };
    if (result.finishReason.unified === "content-filter")
      return { ok: false, failure: "refused", retryAfterMs: null, usage, mayHaveBilled: true };
    const text = result.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("");
    return { ok: true, text, usage, modelAnswered: result.response?.modelId ?? call.model };
  } catch (error) {
    const failed = failureOf(error);
    // A timeout after the send may still have run, and billed, the whole call.
    return {
      ok: false,
      ...failed,
      usage: null,
      ...(failed.failure === "timeout" ? { mayHaveBilled: true as const } : {}),
    };
  }
}

/** `null` when the vendor counted nothing, so the door settles at its estimate, never at zero. */
export function usageOf(usage: LanguageModelV4Usage): AiUsage | null {
  const read = usage.inputTokens.total;
  const written = usage.outputTokens.total;
  if (read === undefined && written === undefined) return null;
  return { in: read ?? 0, out: written ?? 0 };
}

/**
 * The deadline covers the whole stream, headers and every part. Text past `answerBytes`
 * aborts it as `oversized`.
 */
async function streamed(
  call: AiAdapterCall<"text">,
  onPart: (text: string) => void,
): Promise<AiAdapterResult<"text">> {
  const within = deadline(call.limits.deadlineMs, call.signal);
  const encoder = new TextEncoder();
  let text = "";
  let bytes = 0;
  let usage: AiUsage | null = null;
  let modelAnswered = call.model;
  let finish: string | null = null;
  try {
    const { stream } = await modelOf(call, true).doStream({
      prompt: promptOf(call.request),
      maxOutputTokens: call.limits.maxOutput,
      ...(call.settings.temperature === null ? {} : { temperature: call.settings.temperature }),
      responseFormat: { type: "text" },
      includeRawChunks: false,
      abortSignal: within.signal,
    });
    const reader = stream.getReader();
    for (;;) {
      const { done, value: part } = await reader.read();
      if (done) break;
      if (part.type === "text-delta") {
        bytes += encoder.encode(part.delta).byteLength;
        if (bytes > call.limits.answerBytes) {
          await reader.cancel();
          return {
            ok: false,
            failure: "oversized",
            retryAfterMs: null,
            usage,
            mayHaveBilled: true,
          };
        }
        text += part.delta;
        onPart(part.delta);
      } else if (part.type === "response-metadata" && part.modelId) modelAnswered = part.modelId;
      else if (part.type === "finish") {
        usage = usageOf(part.usage);
        finish = part.finishReason.unified;
      } else if (part.type === "error") throw part.error;
    }
  } catch (error) {
    const stopped = within.stoppedBy();
    // Once a part arrived, or after a timeout, the vendor may bill it.
    const began = text.length > 0 || stopped === "timeout" ? { mayHaveBilled: true as const } : {};
    if (stopped === "timeout")
      return { ok: false, failure: "timeout", retryAfterMs: null, usage, ...began };
    if (stopped === "aborted")
      return { ok: false, failure: "failed", retryAfterMs: null, usage, ...began };
    return { ok: false, ...failureOf(error), usage, ...began };
  } finally {
    within.release();
  }
  if (finish === "length")
    return { ok: false, failure: "oversized", retryAfterMs: null, usage, mayHaveBilled: true };
  if (finish === "content-filter")
    return { ok: false, failure: "refused", retryAfterMs: null, usage, mayHaveBilled: true };
  return { ok: true, answer: { text }, usage, modelAnswered };
}

export const openAiCompatibleAdapter = {
  textStream: streamed,
  async text(call) {
    const done = await complete(call, { type: "text" });
    if (!done.ok) return done;
    return {
      ok: true,
      answer: { text: done.text },
      usage: done.usage,
      modelAnswered: done.modelAnswered,
    };
  },
  async structured(call) {
    const done = await complete(call, {
      type: "json",
      schema: call.request.schema as JSONSchema7,
      name: call.request.schemaName,
    });
    if (!done.ok) return done;
    let value: unknown;
    try {
      value = JSON.parse(done.text);
    } catch {
      return { ok: false, failure: "malformed", retryAfterMs: null, usage: done.usage };
    }
    return { ok: true, answer: { value }, usage: done.usage, modelAnswered: done.modelAnswered };
  },
} satisfies AiAdapter;
