import type {
  AiAdapter,
  AiAdapterResult,
  AiCheckResult,
  AiPrompt,
  AiStartResult,
} from "@app/types";
import { env } from "../../config/env";

/**
 * The dev stand-in answers in process at no cost, so a developer runs every AI task without a
 * vendor's key. The door uses it outside production when an endpoint has no key.
 *
 * Production refuses it twice: the policy's boot check rejects a line on it, and it answers
 * nothing there. Its answers are placeholders built from the schema, never a model's output.
 */

export const DEV_MODEL = "dev-stand-in";

/** Counts the prompt's characters in, nothing out. */
function usageOf({ instructions, material }: AiPrompt) {
  return { in: instructions.length + material.join("").length, out: 0 };
}

/** The first value a JSON Schema allows: first enum value, first union branch, shortest list. */
export function placeholderOf(schema: unknown): unknown {
  if (typeof schema !== "object" || schema === null) return null;
  const node = schema as Record<string, unknown>;
  if (Array.isArray(node.enum)) return node.enum[0] ?? null;
  if ("const" in node) return node.const;
  if (Array.isArray(node.anyOf)) return placeholderOf(node.anyOf[0]);
  switch (node.type) {
    case "object":
      return Object.fromEntries(
        Object.entries((node.properties ?? {}) as Record<string, unknown>).map(([key, value]) => [
          key,
          placeholderOf(value),
        ]),
      );
    case "array":
      return Array.from({ length: Number(node.minItems ?? 0) }, () => placeholderOf(node.items));
    case "string": {
      const text = `[${DEV_MODEL}]`.slice(0, Number(node.maxLength ?? Number.POSITIVE_INFINITY));
      return text.padEnd(Number(node.minLength ?? 0), ".");
    }
    case "number":
    case "integer":
      return 0;
    case "boolean":
      return false;
    default:
      return null;
  }
}

const refused = { ok: false, failure: "refused", retryAfterMs: null, usage: null } as const;

/** Streamed a word at a time, so a screen shows a stream arriving. */
export const DEV_DRAFT = `[${DEV_MODEL}] no model was called. This placeholder draft stands in for one, so the screen that streams it runs end to end.`;

export const devStandInAdapter = {
  async text(call): Promise<AiAdapterResult<"text">> {
    if (env.isProduction) return refused;
    return {
      ok: true,
      answer: { text: `[${DEV_MODEL}] no model was called` },
      usage: usageOf(call.request),
      modelAnswered: DEV_MODEL,
    };
  },
  async textStream(call, onPart): Promise<AiAdapterResult<"text">> {
    if (env.isProduction) return refused;
    const words = DEV_DRAFT.split(/(?<= )/);
    for (const [index, word] of words.entries()) {
      // An abort ends as a vendor's call does, counting what it wrote.
      if (call.signal?.aborted)
        return { ok: false, failure: "failed", retryAfterMs: null, usage: { in: 0, out: index } };
      onPart(word);
      // Yields between parts, as a vendor's chunks arrive apart.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    return {
      ok: true,
      answer: { text: DEV_DRAFT },
      usage: usageOf(call.request),
      modelAnswered: DEV_MODEL,
    };
  },
  async structured(call): Promise<AiAdapterResult<"structured">> {
    if (env.isProduction) return refused;
    return {
      ok: true,
      answer: { value: placeholderOf(call.request.schema) },
      usage: usageOf(call.request),
      modelAnswered: DEV_MODEL,
    };
  },
  /** Ends at its first check with one placeholder segment. It fetches no audio. */
  transcription: {
    async start(): Promise<AiStartResult> {
      if (env.isProduction)
        return { ok: false, failure: "refused", retryAfterMs: null, submitted: "no" };
      return { ok: true, vendorJobId: `${DEV_MODEL}-${crypto.randomUUID()}` };
    },
    async check(): Promise<AiCheckResult<"transcription">> {
      if (env.isProduction)
        return { ok: false, failure: "refused", retryAfterMs: null, usage: null, final: true };
      return {
        ok: true,
        state: "done",
        answer: {
          segments: [{ startMs: 0, endMs: 1_000, text: `[${DEV_MODEL}] no model was called` }],
          durationSeconds: 1,
          language: null,
        },
        usage: { in: 1, out: 0 },
        modelAnswered: DEV_MODEL,
      };
    },
    discard: async () => true,
    callbackOf: () => null,
  },
} satisfies AiAdapter;
