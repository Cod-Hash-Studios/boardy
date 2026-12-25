import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { startPeer } from "@app/testing/peer";
import type { AiAdapterCall } from "@app/types";
import { SECOND } from "@app/utils/time";
import { assemblyAiAdapter, segmentsOf } from "../../../src/integrations/ai-assemblyai";
import { startTranscriptionStandIn } from "../../helpers/ai-stand-in";

/**
 * A start or check failure says whether the vendor may still hold the job, or whether the
 * run itself failed. A callback is read only for its token and job id.
 */
const vendor = startTranscriptionStandIn();
const audio = startPeer(() => new Response(new Uint8Array([1, 2, 3])));
afterAll(async () => {
  await vendor.stop();
  await audio.stop();
});
beforeEach(() => vendor.reset());

const limits = { maxOutput: 3_600, answerBytes: 64 * 1024, deadlineMs: 2 * SECOND };
const call = (
  overrides: Partial<AiAdapterCall<"transcription">> = {},
): AiAdapterCall<"transcription"> => ({
  endpoint: { baseUrl: vendor.url, apiKey: vendor.key },
  model: vendor.model,
  request: {
    audioUrl: `${audio.origin}/a.wav`,
    mediaType: "audio/wav",
    language: null,
    callback: null,
  },
  limits,
  settings: { temperature: null },
  ...overrides,
});
const { transcription } = assemblyAiAdapter;

describe("AssemblyAI's adapter", () => {
  it("starts a transcript, then reads it in segments, and deletes it", async () => {
    const started = await transcription.start(call());
    if (!started.ok) throw new Error("the start failed");
    const check = {
      endpoint: call().endpoint,
      model: vendor.model,
      vendorJobId: started.vendorJobId,
      limits,
    };
    vendor.script({ kind: "processing" });
    expect(await transcription.check(check)).toEqual({ ok: true, state: "running" });
    const done = await transcription.check(check);
    expect(done).toMatchObject({ ok: true, state: "done", usage: { in: 4, out: 0 } });
    expect(await transcription.discard(check)).toBe(true);
    // Deleted, so the vendor no longer holds it.
    expect(await transcription.check(check)).toMatchObject({ ok: false, final: true });
  });

  it("says a refused start was not submitted, and one with no answer may have been", async () => {
    expect(
      await transcription.start(call({ endpoint: { baseUrl: vendor.url, apiKey: "wrong" } })),
    ).toEqual({
      ok: false,
      failure: "refused",
      retryAfterMs: null,
      submitted: "no",
    });
    vendor.scriptSubmit({ kind: "status", status: 429, headers: { "retry-after": "7" } });
    expect(await transcription.start(call())).toMatchObject({
      failure: "throttled",
      retryAfterMs: 7_000,
      submitted: "no",
    });
    vendor.scriptSubmit({ kind: "hang" });
    expect(
      await transcription.start(call({ limits: { ...limits, deadlineMs: 100 } })),
    ).toMatchObject({ failure: "timeout", submitted: "unknown" });
  });

  it("fails a run whose audio the vendor could not fetch, finally, and an outage of a check not", async () => {
    const started = await transcription.start(
      call({
        request: { ...call().request, audioUrl: `${audio.origin.replace(/:\d+$/, ":1")}/gone` },
      }),
    );
    if (!started.ok) throw new Error("the start failed");
    const check = {
      endpoint: call().endpoint,
      model: vendor.model,
      vendorJobId: started.vendorJobId,
      limits,
    };
    expect(await transcription.check(check)).toMatchObject({
      ok: false,
      failure: "failed",
      final: true,
    });
    vendor.reset();
    const again = await transcription.start(call());
    if (!again.ok) throw new Error("the start failed");
    vendor.script({ kind: "status", status: 503 });
    expect(await transcription.check({ ...check, vendorJobId: again.vendorJobId })).toMatchObject({
      ok: false,
      failure: "unavailable",
      final: false,
    });
  });

  it("reads a callback for its token and job id, and nothing without its header", () => {
    const body = JSON.stringify({ transcript_id: "t-1", status: "completed" });
    expect(transcription.callbackOf(body, new Headers({ "x-run-token": "tok" }))).toEqual({
      token: "tok",
      vendorJobId: "t-1",
    });
    expect(transcription.callbackOf(body, new Headers())).toBeNull();
    expect(transcription.callbackOf("not json", new Headers({ "x-run-token": "tok" }))).toBeNull();
  });
});

describe("a transcript's segments", () => {
  it("end at a sentence, a pause, or the longest line", () => {
    const long = Array.from({ length: 120 }, (_, i) => ({
      text: "word",
      start: i * 100,
      end: i * 100 + 90,
    }));
    const segments = segmentsOf([
      { text: "One", start: 0, end: 100 },
      { text: "two.", start: 100, end: 200 },
      { text: "After", start: 300, end: 400 },
      { text: "pause", start: 5_000, end: 5_100 },
      ...long.map((w) => ({ ...w, start: w.start + 10_000, end: w.end + 10_000 })),
    ]);
    expect(segments.slice(0, 3)).toEqual([
      { startMs: 0, endMs: 200, text: "One two." },
      { startMs: 300, endMs: 400, text: "After" },
      { startMs: 5_000, endMs: 5_100, text: "pause" },
    ]);
    expect(segments.slice(3).every((s) => s.text.length <= 480)).toBe(true);
    expect(
      segments
        .slice(3)
        .map((s) => s.text)
        .join(" "),
    ).toBe(long.map((w) => w.text).join(" "));
  });
});
