import { startPeer } from "@app/testing/peer";

/**
 * A loopback HTTP stand-in of an OpenAI-compatible vendor, so the real
 * adapter and its bounded fetch run as against the vendor. It refuses what
 * the vendor refuses and plays the scripted steps in turn. Streams follow
 * OpenAI's format, with usage only when `stream_options.include_usage` asks.
 */

export type StandInScript =
  | {
      kind: "answer";
      content: string;
      finish?: "stop" | "length" | "content_filter";
      /** `null` sends no usage, as a vendor may. */
      usage?: { prompt: number; completion: number } | null;
      model?: string;
    }
  | { kind: "status"; status: number; headers?: Record<string, string> }
  | { kind: "hang" }
  | { kind: "oversize"; bytes: number }
  | { kind: "malformed" }
  | { kind: "stall"; parts: readonly string[] };

export interface StandInRequest {
  authorization: string | null;
  body: {
    model: string;
    messages: { role: string; content: unknown }[];
    max_tokens?: number;
    temperature?: number;
    response_format?: { type: string; json_schema?: { strict?: boolean; schema: unknown } };
    stream?: boolean;
    stream_options?: { include_usage?: boolean };
  };
}

export interface StandIn {
  /** Includes `/v1`. */
  url: string;
  key: string;
  models: readonly string[];
  /** Queues the next answers. An empty queue answers `{}`. */
  script: (...steps: StandInScript[]) => void;
  requests: StandInRequest[];
  reset: () => void;
  stop: () => Promise<void>;
}

const error = (status: number, message: string) =>
  Response.json({ error: { message, type: "invalid_request_error" } }, { status });

export function startAiStandIn(
  options: { key?: string; models?: readonly string[] } = {},
): StandIn {
  const key = options.key ?? "sk-stand-in";
  const models = options.models ?? ["stand-in-model-2026-01-01"];
  const queue: StandInScript[] = [];
  const requests: StandInRequest[] = [];
  const server = startPeer(async (request) => {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/v1/chat/completions")
      return error(404, "Unknown route");
    const authorization = request.headers.get("authorization");
    let body: StandInRequest["body"];
    try {
      body = (await request.json()) as StandInRequest["body"];
    } catch {
      return error(400, "The body is no JSON");
    }
    requests.push({ authorization, body });
    if (authorization !== `Bearer ${key}`) return error(401, "Incorrect API key provided");
    if (!Array.isArray(body.messages) || body.messages.length === 0)
      return error(400, "messages is required");
    if (!models.includes(body.model)) return error(404, `The model ${body.model} does not exist`);
    const format = body.response_format;
    if (format?.type === "json_schema" && format.json_schema?.strict !== true)
      return error(400, "A json_schema response format is strict here");

    const step = queue.shift() ?? { kind: "answer", content: "{}" };
    if (body.stream && (step.kind === "answer" || step.kind === "stall"))
      return streamed(step, body, request.signal);
    switch (step.kind) {
      case "stall":
        return error(400, "A stall is streamed: send stream: true");
      case "status":
        return new Response(
          JSON.stringify({ error: { message: "scripted", type: "server_error" } }),
          {
            status: step.status,
            headers: { "content-type": "application/json", ...step.headers },
          },
        );
      case "hang":
        return new Promise<Response>((resolve) =>
          request.signal.addEventListener("abort", () => resolve(error(499, "abandoned")), {
            once: true,
          }),
        );
      case "oversize":
        return new Response(`{"padding":"${"x".repeat(step.bytes)}"}`, {
          headers: { "content-type": "application/json" },
        });
      case "malformed":
        return new Response("<html>Bad gateway</html>", {
          headers: { "content-type": "application/json" },
        });
      case "answer":
        return Response.json({
          id: "chatcmpl-stand-in",
          object: "chat.completion",
          created: 1_700_000_000,
          model: step.model ?? body.model,
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: step.content,
              },
              finish_reason: step.finish ?? "stop",
            },
          ],
          ...(step.usage === null
            ? {}
            : {
                usage: {
                  prompt_tokens: step.usage?.prompt ?? 12,
                  completion_tokens: step.usage?.completion ?? 8,
                  total_tokens: (step.usage?.prompt ?? 12) + (step.usage?.completion ?? 8),
                },
              }),
        });
    }
  });
  return {
    url: `${server.origin}/v1`,
    key,
    models,
    script: (...steps) => queue.push(...steps),
    requests,
    reset: () => {
      queue.length = 0;
      requests.length = 0;
    },
    stop: () => server.stop(),
  };
}

function chunk(model: string, delta: Record<string, string>, extra: Record<string, unknown> = {}) {
  const value = {
    id: "chatcmpl-stand-in",
    object: "chat.completion.chunk",
    created: 1_700_000_000,
    model,
    choices: [{ index: 0, delta, finish_reason: null }],
    ...extra,
  };
  return `data: ${JSON.stringify(value)}\n\n`;
}

/** Streams a word per chunk, then the end and usage, or stalls. */
function streamed(
  step: Extract<StandInScript, { kind: "answer" | "stall" }>,
  body: StandInRequest["body"],
  signal: AbortSignal,
): Response {
  const encoder = new TextEncoder();
  const model = step.kind === "answer" ? (step.model ?? body.model) : body.model;
  const parts = step.kind === "stall" ? step.parts : step.content.split(/(?<= )/);
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(chunk(model, { role: "assistant", content: "" })));
      for (const part of parts) controller.enqueue(encoder.encode(chunk(model, { content: part })));
      if (step.kind === "stall") {
        // Held open until the client aborts.
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        controller.close();
        return;
      }
      const usage = {
        prompt_tokens: step.usage?.prompt ?? 12,
        completion_tokens: step.usage?.completion ?? 8,
        total_tokens: (step.usage?.prompt ?? 12) + (step.usage?.completion ?? 8),
      };
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({
            id: "chatcmpl-stand-in",
            object: "chat.completion.chunk",
            created: 1_700_000_000,
            model,
            choices: [{ index: 0, delta: {}, finish_reason: step.finish ?? "stop" }],
            // OpenAI streams no usage unless asked.
            ...(body.stream_options?.include_usage && step.usage !== null ? { usage } : {}),
          })}\n\n`,
        ),
      );
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream" } });
}

/**
 * A loopback stand-in of AssemblyAI's batch transcription. It refuses what
 * the vendor refuses and fetches the audio from its URL, as the vendor does,
 * so unfetchable audio ends in `error`. Each check plays the next scripted
 * step and completes when none is left.
 */
export type TranscriptStep =
  | { kind: "processing" }
  | { kind: "completed"; words?: { text: string; start: number; end: number }[]; seconds?: number }
  | { kind: "error" }
  | { kind: "status"; status: number; headers?: Record<string, string> }
  | { kind: "hang" };

export interface TranscriptionStandIn {
  url: string;
  key: string;
  model: string;
  /** Each submitted body by transcript id, with its fetched audio. */
  transcripts: Map<
    string,
    { body: Record<string, unknown>; audio: Uint8Array | null; deleted: boolean }
  >;
  /** Queues the next checks' answers. `scriptSubmit` does the same for submits. */
  script: (...steps: TranscriptStep[]) => void;
  scriptSubmit: (...steps: Extract<TranscriptStep, { kind: "status" | "hang" }>[]) => void;
  /** Queues failure statuses for the next deletes. */
  scriptDiscard: (...statuses: number[]) => void;
  sent: { submit: number; check: number; delete: number };
  reset: () => void;
  stop: () => Promise<void>;
}

const vendorError = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ error: message }, { status, headers });

const DEFAULT_WORDS = [
  { text: "Hello", start: 0, end: 400 },
  { text: "world.", start: 400, end: 900 },
  { text: "Second", start: 3_000, end: 3_400 },
  { text: "sentence.", start: 3_400, end: 4_000 },
];

export function startTranscriptionStandIn(): TranscriptionStandIn {
  const key = "aai-stand-in";
  const model = "universal-3-5-pro";
  const transcripts: TranscriptionStandIn["transcripts"] = new Map();
  const queue: TranscriptStep[] = [];
  const submits: Extract<TranscriptStep, { kind: "status" | "hang" }>[] = [];
  const sent = { submit: 0, check: 0, delete: 0 };
  const discards: number[] = [];
  const hang = (request: Request) =>
    new Promise<Response>((resolve) =>
      request.signal.addEventListener("abort", () => resolve(vendorError(499, "abandoned")), {
        once: true,
      }),
    );
  const server = startPeer(async (request) => {
    const url = new URL(request.url);
    if (request.headers.get("authorization") !== key) return vendorError(401, "Invalid API key");
    if (request.method === "POST" && url.pathname === "/v2/transcript") {
      sent.submit++;
      const step = submits.shift();
      if (step?.kind === "hang") return hang(request);
      if (step?.kind === "status") return vendorError(step.status, "scripted", step.headers);
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return vendorError(400, "The body is no JSON");
      }
      if (typeof body.audio_url !== "string") return vendorError(400, "audio_url is required");
      const models = body.speech_models;
      if (!Array.isArray(models) || !models.every((m) => m === model || m === "universal-2"))
        return vendorError(400, "speech_models names a model it does not serve");
      if (
        (body.webhook_auth_header_name === undefined) !==
        (body.webhook_auth_header_value === undefined)
      )
        return vendorError(400, "webhook_auth_header_name requires webhook_auth_header_value");
      const audio = await fetch(body.audio_url).then(
        async (answer) => (answer.ok ? new Uint8Array(await answer.arrayBuffer()) : null),
        () => null,
      );
      const id = crypto.randomUUID();
      transcripts.set(id, { body, audio, deleted: false });
      return Response.json({ id, status: "queued" });
    }
    const match = /^\/v2\/transcript\/([^/]+)$/.exec(url.pathname);
    const transcript = match?.[1] ? transcripts.get(match[1]) : undefined;
    if (!transcript || transcript.deleted) return vendorError(404, "Transcript not found");
    if (request.method === "DELETE") {
      sent.delete++;
      const status = discards.shift();
      if (status !== undefined) return vendorError(status, "scripted");
      transcript.deleted = true;
      return Response.json({ id: match?.[1], status: "completed", text: null, words: null });
    }
    if (request.method !== "GET") return vendorError(405, "Method not allowed");
    sent.check++;
    const step: TranscriptStep =
      transcript.audio === null ? { kind: "error" } : (queue.shift() ?? { kind: "completed" });
    switch (step.kind) {
      case "hang":
        return hang(request);
      case "status":
        return vendorError(step.status, "scripted", step.headers);
      case "processing":
        return Response.json({ id: match?.[1], status: "processing" });
      case "error":
        return Response.json({
          id: match?.[1],
          status: "error",
          error: "Download error: the audio could not be fetched",
        });
      case "completed": {
        const words = step.words ?? DEFAULT_WORDS;
        return Response.json({
          id: match?.[1],
          status: "completed",
          text: words.map((word) => word.text).join(" "),
          words: words.map((word) => ({ ...word, confidence: 0.9, speaker: null })),
          audio_duration: step.seconds ?? 4,
          language_code: "en",
          speech_model_used: model,
        });
      }
    }
  });
  return {
    url: server.origin,
    key,
    model,
    transcripts,
    script: (...steps) => queue.push(...steps),
    scriptSubmit: (...steps) => submits.push(...steps),
    scriptDiscard: (...statuses) => discards.push(...statuses),
    sent,
    reset: () => {
      queue.length = 0;
      submits.length = 0;
      discards.length = 0;
      transcripts.clear();
      Object.assign(sent, { submit: 0, check: 0, delete: 0 });
    },
    stop: () => server.stop(),
  };
}
