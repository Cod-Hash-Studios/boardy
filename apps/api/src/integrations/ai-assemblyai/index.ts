import type { AiAdapter, AiCheckResult, AiRunCall, AiSegment, AiStartResult } from "@app/types";
import type { AiFailure } from "@app/types/modules/ai/enums";
import { SECOND } from "@app/utils/time";
import { z } from "zod";
import {
  fetchWithin,
  OversizedAnswer,
  readAtMost,
  retryAfterMs,
  UnansweredError,
} from "../../common/outbound";

/**
 * AssemblyAI's batch transcription as a long run, on its REST API (assemblyai.com/docs,
 * "Transcribe" and "Webhooks"). The EU host is `api.eu.assemblyai.com`.
 *
 * - `POST /v2/transcript` answers the job's `id`. `audio_end_at` cuts the audio, and billing
 *   follows the range transcribed.
 * - `GET /v2/transcript/{id}` answers the status and, once completed, the words in
 *   milliseconds. It allows 60 requests a minute per transcript.
 * - The webhook body holds no transcript, so the door checks the run to read it.
 * - The vendor keeps a transcript 30 days, so the door deletes it once settled (`discard`).
 *
 * The vendor's error text may quote the audio, so it never leaves this file.
 */

/** The header the vendor's callback carries the run's token in. */
export const CALLBACK_HEADER = "x-run-token";

/** In characters. Matches `ANSWER_LINE_MAX` (`modules/ai/tasks.ts`). */
const SEGMENT_MAX = 480;
/** A silence this long between two words ends a segment. */
const PAUSE_MS = 1_500;

const startedSchema = z.object({ id: z.string().min(1), status: z.string() });
const transcriptSchema = z.object({
  status: z.enum(["queued", "processing", "completed", "error"]),
  words: z
    .array(z.object({ text: z.string(), start: z.number().min(0), end: z.number().min(0) }))
    .nullish(),
  audio_duration: z.number().min(0).nullish(),
  language_code: z.string().nullish(),
  speech_model_used: z.string().nullish(),
});
const callbackSchema = z.object({ transcript_id: z.string().min(1), status: z.string() });

function failureOfStatus(status: number): AiFailure {
  if (status === 429) return "throttled";
  if (status === 408 || status === 504) return "timeout";
  if (status === 413) return "oversized";
  if (status >= 500) return "unavailable";
  return "refused";
}

/** Rethrows anything but a network or size failure, since that is a bug in the code. */
function failureOfError(error: unknown): AiFailure {
  if (error instanceof OversizedAnswer) return "oversized";
  if (error instanceof UnansweredError)
    return error.reason === "network" ? "unavailable" : "timeout";
  throw error;
}

/** Groups words into segments. A sentence end, a pause or `SEGMENT_MAX` closes each. */
export function segmentsOf(
  words: readonly { text: string; start: number; end: number }[],
): AiSegment[] {
  const segments: AiSegment[] = [];
  let current: AiSegment | null = null;
  for (const word of words) {
    const text = word.text.trim();
    if (!text) continue;
    const open: AiSegment | null = current;
    const joins =
      open !== null &&
      word.start - open.endMs <= PAUSE_MS &&
      open.text.length + 1 + text.length <= SEGMENT_MAX;
    if (open !== null && !joins) segments.push(open);
    const next: AiSegment =
      open !== null && joins
        ? {
            startMs: open.startMs,
            endMs: Math.max(open.endMs, word.end),
            text: `${open.text} ${text}`,
          }
        : {
            startMs: word.start,
            endMs: Math.max(word.start, word.end),
            text: text.slice(0, SEGMENT_MAX),
          };
    if (/[.?!…]$/.test(text)) {
      segments.push(next);
      current = null;
    } else current = next;
  }
  if (current) segments.push(current);
  return segments;
}

const headersOf = (apiKey: string) => ({
  authorization: apiKey,
  "content-type": "application/json",
});

/** Lowercase keys, as `retryAfterMs()` expects. */
const headerRecord = (response: Response) => Object.fromEntries(response.headers);

async function transcriptOf(call: AiRunCall): Promise<Response> {
  return fetchWithin(
    call.limits.deadlineMs,
    `${call.endpoint.baseUrl}/v2/transcript/${encodeURIComponent(call.vendorJobId)}`,
    { headers: headersOf(call.endpoint.apiKey), signal: call.signal },
    readAtMost(call.limits.answerBytes),
  );
}

export const assemblyAiAdapter = {
  transcription: {
    async start(call): Promise<AiStartResult> {
      const { audioUrl, language, callback } = call.request;
      const body = {
        audio_url: audioUrl,
        speech_models: [call.model],
        // Billing follows the range transcribed, so this caps the cost at the line's bound.
        audio_end_at: call.limits.maxOutput * SECOND,
        ...(language ? { language_code: language } : { language_detection: true }),
        ...(callback
          ? {
              webhook_url: callback.url,
              webhook_auth_header_name: CALLBACK_HEADER,
              webhook_auth_header_value: callback.token,
            }
          : {}),
      };
      let response: Response;
      try {
        response = await fetchWithin(
          call.limits.deadlineMs,
          `${call.endpoint.baseUrl}/v2/transcript`,
          {
            method: "POST",
            headers: headersOf(call.endpoint.apiKey),
            body: JSON.stringify(body),
            signal: call.signal,
          },
          readAtMost(64 * 1024),
        );
      } catch (error) {
        // No answer came: the vendor may hold the job.
        return {
          ok: false,
          failure: failureOfError(error),
          retryAfterMs: null,
          submitted: "unknown",
        };
      }
      if (!response.ok)
        return {
          ok: false,
          failure: failureOfStatus(response.status),
          retryAfterMs: response.status === 429 ? retryAfterMs(headerRecord(response)) : null,
          submitted: "no",
        };
      const started = startedSchema.safeParse(await response.json().catch(() => null));
      // A success the door cannot read holds a job it cannot name.
      if (!started.success)
        return { ok: false, failure: "malformed", retryAfterMs: null, submitted: "unknown" };
      return { ok: true, vendorJobId: started.data.id };
    },

    async check(call): Promise<AiCheckResult<"transcription">> {
      let response: Response;
      try {
        response = await transcriptOf(call);
      } catch (error) {
        return {
          ok: false,
          failure: failureOfError(error),
          retryAfterMs: null,
          usage: null,
          final: false,
        };
      }
      if (response.status === 404)
        return { ok: false, failure: "failed", retryAfterMs: null, usage: null, final: true };
      if (!response.ok)
        return {
          ok: false,
          failure: failureOfStatus(response.status),
          retryAfterMs: response.status === 429 ? retryAfterMs(headerRecord(response)) : null,
          usage: null,
          // A key refused stays refused; an outage passes.
          final: response.status === 401 || response.status === 403,
        };
      const read = transcriptSchema.safeParse(await response.json().catch(() => null));
      if (!read.success)
        return { ok: false, failure: "malformed", retryAfterMs: null, usage: null, final: false };
      const transcript = read.data;
      if (transcript.status === "queued" || transcript.status === "processing")
        return { ok: true, state: "running" };
      if (transcript.status === "error")
        return { ok: false, failure: "failed", retryAfterMs: null, usage: null, final: true };
      const durationSeconds = Math.ceil(transcript.audio_duration ?? 0);
      // `audio_end_at` cut the billed range at the bound.
      const billed = Math.min(durationSeconds, call.limits.maxOutput);
      return {
        ok: true,
        state: "done",
        answer: {
          segments: segmentsOf(transcript.words ?? []),
          durationSeconds,
          language: transcript.language_code ?? null,
        },
        usage: { in: billed, out: 0 },
        modelAnswered: transcript.speech_model_used ?? call.model,
      };
    },

    async discard(call) {
      const response = await fetchWithin(
        call.limits.deadlineMs,
        `${call.endpoint.baseUrl}/v2/transcript/${encodeURIComponent(call.vendorJobId)}`,
        { method: "DELETE", headers: headersOf(call.endpoint.apiKey), signal: call.signal },
      ).catch(() => null);
      return response !== null && (response.ok || response.status === 404);
    },

    callbackOf(body, headers) {
      const token = headers.get(CALLBACK_HEADER);
      if (!token) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        return null;
      }
      const callback = callbackSchema.safeParse(parsed);
      return callback.success ? { token, vendorJobId: callback.data.transcript_id } : null;
    },
  },
} satisfies AiAdapter;
