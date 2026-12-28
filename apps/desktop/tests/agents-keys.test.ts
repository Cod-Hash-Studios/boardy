import { describe, expect, it } from "bun:test";
import {
  anthropicRequest,
  drawWithKey,
  eventsOf,
  type KeyRun,
  type KeySession,
  keyFault,
  openaiRequest,
} from "../src/agents/keys";
import type { Step } from "../src/agents/steps";

const run: KeyRun = {
  key: "sk-person",
  secret: "cb_link",
  connector: "https://boardy.design/api/mcp",
  links: [],
  words: "Draw",
};

const streamed = (...events: unknown[]) =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));

/** Draws against answers given in turn, and keeps what was asked. */
async function draw(
  id: "anthropic-key" | "openai-key",
  answers: (Response | Error)[],
  session: KeySession | null = null,
) {
  const steps: Step[] = [];
  const asked: Record<string, unknown>[] = [];
  const after = await drawWithKey(id, run, session, {
    fetch: async (_url, init) => {
      asked.push(JSON.parse(String(init.body)));
      const answer = answers.shift();
      if (!(answer instanceof Response)) throw answer;
      return answer;
    },
    step: (step) => steps.push(step),
    signal: new AbortController().signal,
  });
  return { steps, asked, after };
}

const start = (content_block: unknown) => ({
  type: "content_block_start",
  index: 0,
  content_block,
});
const delta = (delta: unknown) => ({ type: "content_block_delta", index: 0, delta });
const stop = { type: "content_block_stop", index: 0 };
const message = (stop_reason: string) => ({ type: "message_delta", delta: { stop_reason } });
const writes = [
  start({ type: "mcp_tool_use", id: "m1", name: "write", server_name: "boardy", input: {} }),
  delta({ type: "input_json_delta", partial_json: '{"path":"a.' }),
  delta({ type: "input_json_delta", partial_json: 'html"}' }),
  stop,
  start({ type: "mcp_tool_result", tool_use_id: "m1", is_error: false, content: [] }),
  stop,
];
const says = [
  start({ type: "text", text: "" }),
  delta({ type: "text_delta", text: "It is " }),
  delta({ type: "text_delta", text: "there." }),
  stop,
];

describe("a drawing paid by an Anthropic key", () => {
  it("says what was done and said, sending a paused answer back as it came", async () => {
    const { steps, asked, after } = await draw("anthropic-key", [
      streamed(...writes, message("pause_turn")),
      streamed(...says, message("end_turn")),
    ]);
    expect(steps).toEqual([
      { kind: "did", tool: "write", screens: ["a.html"] },
      { kind: "said", text: "It is there." },
      { kind: "ended", fault: null },
    ]);
    const paused = {
      role: "assistant",
      content: [
        {
          type: "mcp_tool_use",
          id: "m1",
          name: "write",
          server_name: "boardy",
          input: { path: "a.html" },
        },
        { type: "mcp_tool_result", tool_use_id: "m1", is_error: false, content: [] },
      ],
    };
    expect(asked[1]?.messages).toEqual([{ role: "user", content: "Draw" }, paused]);
    // The next words follow the whole conversation.
    const next = await draw("anthropic-key", [streamed(message("end_turn"))], after);
    expect(next.asked[0]?.messages).toHaveLength(4);
  });

  it("tells a stream cut from an answer whole, and a refusal by its status", async () => {
    expect((await draw("anthropic-key", [streamed(...says)])).steps.at(-1)).toEqual({
      kind: "ended",
      fault: "offline",
    });
    expect((await draw("anthropic-key", [new Response("{}", { status: 401 })])).steps).toEqual([
      { kind: "ended", fault: "signed-out" },
    ]);
    expect((await draw("anthropic-key", [new Error("no network")])).steps).toEqual([
      { kind: "ended", fault: "offline" },
    ]);
  });

  it("opens the pages pasted alone, and nothing at all with none", () => {
    expect(anthropicRequest(run, []).body).toMatchObject({ tools: [{ type: "mcp_toolset" }] });
    const { body } = anthropicRequest({ ...run, links: ["https://example.com/a"] }, []);
    expect((body as { tools: unknown[] }).tools[1]).toMatchObject({
      allowed_domains: ["example.com"],
      url_sources: { server_tool_results: { type: "none" } },
    });
  });
});

describe("a drawing paid by an OpenAI key", () => {
  it("says what was done and said, and goes on from its last answer", async () => {
    const call = {
      type: "mcp_call",
      name: "write",
      arguments: '{"path":"a.html"}',
      error: null,
      output: "ok",
    };
    const { steps, after } = await draw("openai-key", [
      streamed(
        { type: "response.created", response: { id: "resp_1" } },
        { type: "response.output_item.done", item: { type: "mcp_list_tools", tools: [] } },
        { type: "response.output_item.done", item: call },
        { type: "response.output_item.done", item: { ...call, error: "refused" } },
        {
          type: "response.output_item.done",
          item: { type: "message", content: [{ type: "output_text", text: "It is there." }] },
        },
        { type: "response.completed", response: { id: "resp_1" } },
      ),
    ]);
    expect(steps).toEqual([
      { kind: "did", tool: "write", screens: ["a.html"] },
      { kind: "said", text: "It is there." },
      { kind: "ended", fault: null },
    ]);
    expect(after).toBe("resp_1");
    expect(openaiRequest(run, "resp_1").body).toMatchObject({ previous_response_id: "resp_1" });
  });

  it("tells a stream cut, and a quota spent", async () => {
    expect((await draw("openai-key", [streamed()])).steps).toEqual([
      { kind: "ended", fault: "offline" },
    ]);
    const failed = { type: "response.failed", response: { error: { code: "insufficient_quota" } } };
    expect((await draw("openai-key", [streamed(failed)])).steps).toEqual([
      { kind: "ended", fault: "limit" },
    ]);
  });
});

it("a provider's stream is read whole wherever its chunks are cut", async () => {
  const bytes = new TextEncoder().encode(
    'event: a\ndata: {"said":"été"}\n\ndata: {"said":2}\r\n\r\n',
  );
  async function* cut() {
    for (const byte of bytes) yield Uint8Array.of(byte);
  }
  expect(await Array.fromAsync(eventsOf(cut()))).toEqual([{ said: "été" }, { said: 2 }]);
});

it.each([
  [400, "Your credit balance is too low", "limit"],
  [429, "", "limit"],
  [403, "", "signed-out"],
  [529, "overloaded_error", "unknown"],
] as const)("a provider's %i %p is %s", (status, text, fault) => {
  expect(keyFault(status, text)).toBe(fault);
});
