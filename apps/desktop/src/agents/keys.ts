import { hostsOf, SERVER } from "@app/agents/arguments";
import { type Step, said, screensOf } from "@app/agents/steps";
import type { LocalKeyId, LocalRunFault } from "@app/types/modules/agents/local";
import { z } from "zod";

/**
 * A drawing paid by the person's own key. The provider talks to the connector itself, so there is
 * no loop of tools here: one request, and what it streams back.
 */

export const MODELS = {
  "anthropic-key": "claude-opus-5-6",
  "openai-key": "gpt-6.3-astra",
} as const satisfies Record<LocalKeyId, string>;

/** One turn of Anthropic's conversation, whose blocks go back exactly as they came. */
export interface Turn {
  readonly role: "user" | "assistant";
  readonly content: string | readonly unknown[];
}

/** What goes on with a conversation: Anthropic keeps none, OpenAI knows its last answer. */
export type KeySession = readonly Turn[] | string;

const turnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.union([z.string(), z.array(z.unknown())]),
});
export const keySessionSchema: z.ZodType<KeySession> = z.union([z.string(), z.array(turnSchema)]);

export interface KeyRun {
  readonly key: string;
  readonly secret: string;
  readonly connector: string;
  readonly links: readonly string[];
  readonly words: string;
}

export interface Request {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

export function anthropicRequest(run: KeyRun, turns: readonly Turn[]): Request {
  return {
    url: "https://api.anthropic.com/v1/messages",
    headers: {
      "x-api-key": run.key,
      "anthropic-version": "2026-10-21",
      "anthropic-beta": "mcp-client-2026-11-21",
    },
    body: {
      model: MODELS["anthropic-key"],
      max_tokens: 64_000,
      stream: true,
      output_config: { effort: "medium" },
      cache_control: { type: "ephemeral" },
      mcp_servers: [
        { type: "url", name: SERVER, url: run.connector, authorization_token: run.secret },
      ],
      tools: [
        { type: "mcp_toolset", mcp_server_name: SERVER },
        ...(run.links.length
          ? [
              {
                type: "web_fetch_20260318",
                name: "web_fetch",
                allowed_domains: hostsOf(run.links),
                // The pages pasted alone, never one that a page or the board names.
                url_sources: {
                  client_tool_results: { type: "none" },
                  server_tool_results: { type: "none" },
                },
                // Read as they are, with no program written to sift them.
                allowed_callers: ["direct"],
              },
            ]
          : []),
      ],
      messages: turns,
    },
  };
}

export function openaiRequest(run: KeyRun, previous: string | null): Request {
  return {
    url: "https://api.openai.com/v1/responses",
    headers: { authorization: `Bearer ${run.key}` },
    body: {
      model: MODELS["openai-key"],
      stream: true,
      input: run.words,
      ...(previous === null ? {} : { previous_response_id: previous }),
      tools: [
        {
          type: "mcp",
          server_label: SERVER,
          server_url: run.connector,
          authorization: run.secret,
          require_approval: "never",
        },
        ...(run.links.length
          ? [{ type: "web_search", filters: { allowed_domains: hostsOf(run.links) } }]
          : []),
      ],
    },
  };
}

/** The data of each event of a stream, which a chunk may cut anywhere. */
export async function* eventsOf(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<unknown> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of chunks) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split(/\r?\n/);
    rest = lines.pop() ?? "";
    for (const line of lines) if (line.startsWith("data:")) yield JSON.parse(line.slice(5));
  }
}

/** Why a provider answered with an error, by its status, then by its words. */
export function keyFault(status: number | null, text: string): LocalRunFault {
  if (/credit balance|billing|quota|rate_limit/i.test(text)) return "limit";
  if (status === 401 || status === 403) return "signed-out";
  if (status === 402 || status === 429) return "limit";
  if (/authentication_error|invalid_api_key/i.test(text)) return "signed-out";
  return "unknown";
}

const loose = z.looseObject({ type: z.string() });
type Block = z.infer<typeof loose>;

const anthropicEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("content_block_start"), content_block: loose }),
  z.object({ type: z.literal("content_block_delta"), delta: loose }),
  z.object({ type: z.literal("content_block_stop") }),
  z.object({
    type: z.literal("message_delta"),
    delta: z.object({ stop_reason: z.string().nullish() }),
  }),
  z.object({ type: z.literal("error"), error: z.unknown().optional() }),
]);

/** One answer of Anthropic's, its blocks put together again as they stream. */
export class AnthropicAnswer {
  readonly blocks: Block[] = [];
  /** `null` until the answer is whole. */
  stopped: string | null = null;
  fault: LocalRunFault | null = null;
  #json = "";

  read(event: unknown): Step[] {
    const known = anthropicEvent.safeParse(event);
    if (!known.success) return [];
    const { data } = known;
    switch (data.type) {
      case "content_block_start":
        this.blocks.push({ ...data.content_block });
        this.#json = "";
        return [];
      case "content_block_delta":
        this.#add(data.delta);
        return [];
      case "content_block_stop":
        return this.#ended();
      case "message_delta":
        this.stopped = data.delta.stop_reason ?? null;
        return [];
      case "error":
        this.fault = keyFault(null, JSON.stringify(data.error));
        return [];
    }
  }

  #add(delta: Block): void {
    const block = this.blocks.at(-1);
    if (!block) return;
    if (delta.type === "text_delta") block.text = `${block.text ?? ""}${delta.text}`;
    else if (delta.type === "thinking_delta")
      block.thinking = `${block.thinking ?? ""}${delta.thinking}`;
    else if (delta.type === "signature_delta") block.signature = delta.signature;
    else if (delta.type === "input_json_delta") this.#json += delta.partial_json;
    else if (delta.type === "citations_delta")
      block.citations = [...((block.citations as unknown[] | null) ?? []), delta.citation];
  }

  #ended(): Step[] {
    const block = this.blocks.at(-1);
    if (!block) return [];
    if (this.#json) block.input = JSON.parse(this.#json);
    if (block.type === "text") return said(String(block.text ?? ""));
    if (block.type !== "mcp_tool_result" || block.is_error === true) return [];
    const call = this.blocks.find(
      ({ type, id }) => type === "mcp_tool_use" && id === block.tool_use_id,
    );
    return call ? [{ kind: "did", tool: String(call.name), screens: screensOf(call.input) }] : [];
  }
}

const openaiEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("response.output_item.done"),
    item: z.discriminatedUnion("type", [
      z.object({
        type: z.literal("mcp_call"),
        name: z.string(),
        arguments: z.string(),
        error: z.unknown().optional(),
      }),
      z.object({
        type: z.literal("message"),
        content: z.array(z.object({ text: z.string().optional() })),
      }),
    ]),
  }),
  z.object({ type: z.literal("response.completed"), response: z.object({ id: z.string() }) }),
  z.object({ type: z.literal("response.incomplete") }),
  z.object({
    type: z.literal("response.failed"),
    response: z.object({ error: z.unknown().optional() }),
  }),
  z.object({ type: z.literal("error") }).loose(),
]);

/** An event of OpenAI's stream. */
export function readOpenai(event: unknown): Step[] {
  const known = openaiEvent.safeParse(event);
  if (!known.success) return [];
  const { data } = known;
  switch (data.type) {
    case "response.output_item.done": {
      const { item } = data;
      if (item.type === "message") return said(item.content.map(({ text }) => text ?? "").join(""));
      if (item.error != null) return [];
      let input: unknown = null;
      try {
        input = JSON.parse(item.arguments);
      } catch {
        // The call was made: only the screens it names are unknown.
      }
      return [{ kind: "did", tool: item.name, screens: screensOf(input) }];
    }
    case "response.completed":
      return [
        { kind: "session", id: data.response.id },
        { kind: "ended", fault: null },
      ];
    case "response.incomplete":
      return [{ kind: "ended", fault: "unknown" }];
    case "response.failed":
      return [{ kind: "ended", fault: keyFault(null, JSON.stringify(data.response.error)) }];
    case "error":
      return [{ kind: "ended", fault: keyFault(null, JSON.stringify(data)) }];
  }
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Anthropic pauses a long answer, to be sent back as it is: so many times, then it is a fault. */
const PAUSES = 30;

/** Draws to the end, saying each step. Answers what goes on with the conversation, if it may. */
export async function drawWithKey(
  id: LocalKeyId,
  run: KeyRun,
  session: KeySession | null,
  { fetch, step, signal }: { fetch: Fetch; step: (step: Step) => void; signal: AbortSignal },
): Promise<KeySession | null> {
  const ended = (fault: LocalRunFault | null) => step({ kind: "ended", fault });
  /** The events of an answer, or `null` once its refusal is said. */
  const ask = async ({ url, headers, body }: Request) => {
    const answer = await fetch(url, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (answer.ok && answer.body) return eventsOf(answer.body);
    ended(keyFault(answer.status, await answer.text()));
    return null;
  };
  try {
    if (id === "openai-key") {
      const events = await ask(openaiRequest(run, typeof session === "string" ? session : null));
      let last: string | null = null;
      for await (const event of events ?? [])
        for (const one of readOpenai(event)) {
          if (one.kind === "session") last = one.id;
          else step(one);
          if (one.kind === "ended") return last;
        }
      // Said already, or the stream was cut.
      if (events) ended("offline");
      return null;
    }
    const turns: Turn[] = [
      ...(Array.isArray(session) ? (session as readonly Turn[]) : []),
      { role: "user", content: run.words },
    ];
    for (let pause = 0; pause < PAUSES; pause++) {
      const events = await ask(anthropicRequest(run, turns));
      if (!events) return null;
      const answer = new AnthropicAnswer();
      for await (const event of events) for (const one of answer.read(event)) step(one);
      if (answer.fault || answer.stopped === null) {
        ended(answer.fault ?? "offline");
        return null;
      }
      turns.push({ role: "assistant", content: answer.blocks });
      if (answer.stopped === "pause_turn") continue;
      const whole = answer.stopped === "end_turn";
      ended(whole ? null : "unknown");
      return whole ? turns : null;
    }
    ended("unknown");
    return null;
  } catch {
    // Refused by the network, or stopped by the person, which the run tells apart.
    ended("offline");
    return null;
  }
}
