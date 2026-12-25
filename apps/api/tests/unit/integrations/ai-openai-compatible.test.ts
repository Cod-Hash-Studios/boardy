import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import type { AiAdapterCall } from "@app/types";
import { SECOND } from "@app/utils/time";
import { retryAfterMs } from "../../../src/common/outbound";
import { openAiCompatibleAdapter } from "../../../src/integrations/ai-openai-compatible";
import { startAiStandIn } from "../../helpers/ai-stand-in";

/** Every vendor answer becomes an answer with its usage or a closed failure, with none of the vendor's words. */
const standIn = startAiStandIn();
afterAll(() => standIn.stop());
beforeEach(() => standIn.reset());

const schema = {
  type: "object",
  properties: { answer: { type: "string", maxLength: 20 } },
  required: ["answer"],
  additionalProperties: false,
};

function call(overrides: Partial<AiAdapterCall<"structured">> = {}): AiAdapterCall<"structured"> {
  return {
    endpoint: { baseUrl: standIn.url, apiKey: standIn.key },
    model: standIn.models[0] as string,
    request: {
      instructions: "Extract the answer.",
      material: ["First piece.", "Second piece."],
      schema,
      schemaName: "probe",
    },
    limits: { maxOutput: 200, answerBytes: 16 * 1024, deadlineMs: 5 * SECOND },
    settings: { temperature: 0 },
    ...overrides,
  };
}

describe("the OpenAI-compatible adapter", () => {
  it("answers the parsed JSON, the usage and the model that answered", async () => {
    standIn.script({
      kind: "answer",
      content: '{"answer":"yes"}',
      usage: { prompt: 30, completion: 5 },
      model: "stand-in-model-2026-01-01-eu",
    });
    expect(await openAiCompatibleAdapter.structured(call())).toEqual({
      ok: true,
      answer: { value: { answer: "yes" } },
      usage: { in: 30, out: 5 },
      modelAnswered: "stand-in-model-2026-01-01-eu",
    });
  });

  it("sends the instructions as the system message and each piece of material apart, strictly", async () => {
    standIn.script({ kind: "answer", content: '{"answer":"yes"}' });
    await openAiCompatibleAdapter.structured(call());
    const [sent] = standIn.requests;
    expect(sent?.body.messages).toEqual([
      { role: "system", content: "Extract the answer." },
      { role: "user", content: "First piece." },
      { role: "user", content: "Second piece." },
    ]);
    expect(sent?.body.max_tokens).toBe(200);
    expect(sent?.body.response_format?.json_schema?.strict).toBe(true);
  });

  it("fails each scripted fault with its closed failure", async () => {
    const cases = [
      [{ kind: "status", status: 429, headers: { "retry-after": "7" } }, "throttled", 7_000],
      [{ kind: "status", status: 500 }, "unavailable", null],
      [{ kind: "status", status: 400 }, "refused", null],
      [{ kind: "oversize", bytes: 32 * 1024 }, "oversized", null],
      [{ kind: "answer", content: '{"answer":"cut', finish: "length" }, "oversized", null],
      [{ kind: "malformed" }, "malformed", null],
      [{ kind: "answer", content: "not json" }, "malformed", null],
    ] as const;
    for (const [step, failure, wait] of cases) {
      standIn.script(step);
      const result = await openAiCompatibleAdapter.structured(call());
      expect({
        step: step.kind,
        result: result.ok ? "ok" : [result.failure, result.retryAfterMs],
      }).toEqual({
        step: step.kind,
        result: [failure, wait],
      });
    }
  });

  it("is refused without the vendor's key, and keeps the vendor's words out of the failure", async () => {
    const result = await openAiCompatibleAdapter.structured(
      call({ endpoint: { baseUrl: standIn.url, apiKey: "sk-wrong" } }),
    );
    expect(result).toEqual({ ok: false, failure: "refused", retryAfterMs: null, usage: null });
  });

  it("times out a vendor that never answers, at the call's deadline", async () => {
    standIn.script({ kind: "hang" });
    const result = await openAiCompatibleAdapter.structured(
      call({ limits: { maxOutput: 200, answerBytes: 16 * 1024, deadlineMs: 200 } }),
    );
    expect(result.ok ? "ok" : result.failure).toBe("timeout");
    // Sent but not answered in time: the vendor may have run it and will bill it.
    expect(!result.ok && result.mayHaveBilled).toBe(true);
  });

  it("answers no usage, never zero, when the vendor counted none", async () => {
    standIn.script({ kind: "answer", content: '{"answer":"yes"}', usage: null });
    const result = await openAiCompatibleAdapter.structured(call());
    expect(result.ok && result.usage).toBeNull();
  });

  it("stops when the job's attempt is given up on", async () => {
    standIn.script({ kind: "hang" });
    const attempt = new AbortController();
    const pending = openAiCompatibleAdapter.structured(call({ signal: attempt.signal }));
    attempt.abort(new DOMException("The attempt expired", "AbortError"));
    const result = await pending;
    expect(result.ok ? "ok" : result.failure).toBe("timeout");
  });
});

describe("Retry-After", () => {
  it("is read in seconds, as a date, or as OpenAI's milliseconds", () => {
    const now = Date.parse("2026-11-08T10:00:00Z");
    expect(retryAfterMs({ "retry-after": "3" }, now)).toBe(3_000);
    expect(retryAfterMs({ "retry-after": "Sun, 08 Nov 2026 10:00:05 GMT" }, now)).toBe(5_000);
    expect(retryAfterMs({ "retry-after-ms": "250", "retry-after": "3" }, now)).toBe(250);
    expect(retryAfterMs({}, now)).toBeNull();
  });
});
