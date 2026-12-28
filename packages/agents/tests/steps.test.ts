import { describe, expect, it } from "bun:test";
import { claudeReader, codexFault, readCodex, screensOf } from "../src/steps";

/** Lines of Claude Code 2.1.358 and of codex-cli 0.180.0, shortened to the fields that are read. */
const readAll = (reader: (line: string) => unknown[], lines: readonly unknown[]) =>
  lines.flatMap((line) => reader(JSON.stringify(line)));

const init = (tools: string[], status = "connected") => ({
  type: "system",
  subtype: "init",
  session_id: "99bb0d81-938b-4ee8-95c4-8b2de1ccdee3",
  tools,
  mcp_servers: [{ name: "boardy", status, source: "dynamic" }],
  apiKeySource: "none",
});
const claudeSays = (...content: unknown[]) => ({
  type: "assistant",
  message: { model: "claude-opus-5-6", role: "assistant", content },
  parent_tool_use_id: null,
});
const use = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });
const result = (id: string, is_error?: boolean) => ({
  type: "user",
  message: {
    role: "user",
    content: [
      { tool_use_id: id, type: "tool_result", content: [{ type: "text", text: "ok" }], is_error },
    ],
  },
});
const ends = (is_error: boolean) => ({
  duration_api_ms: 1,
  type: "result",
  is_error,
  subtype: "success",
});

describe("Claude Code's lines", () => {
  it("say its session, what it did once done, what it said, and its end", () => {
    const steps = readAll(claudeReader(), [
      init(["WebFetch", "mcp__boardy__context", "mcp__boardy__write"]),
      claudeSays({ type: "thinking", thinking: "", signature: "x" }),
      claudeSays(
        use("t1", "mcp__boardy__write", { board: "b", files: [{ path: "a.html", content: "" }] }),
      ),
      claudeSays(use("t2", "WebFetch", { url: "https://example.com" })),
      result("t1"),
      result("t2"),
      claudeSays({ type: "text", text: "Three directions are on the board." }),
      ends(false),
    ]);
    expect(steps).toEqual([
      { kind: "session", id: "99bb0d81-938b-4ee8-95c4-8b2de1ccdee3" },
      { kind: "did", tool: "write", screens: ["a.html"] },
      { kind: "said", text: "Three directions are on the board." },
      { kind: "ended", fault: null },
    ]);
  });

  it("say what it thought, cut where it runs on, and nothing of a thought it keeps", () => {
    const steps = readAll(claudeReader(), [
      claudeSays({ type: "thinking", thinking: "", signature: "x" }),
      claudeSays({ type: "thinking", thinking: " The page needs one big title. ", signature: "x" }),
      claudeSays({ type: "thinking", thinking: "a".repeat(5000), signature: "x" }),
    ]);
    expect(steps).toEqual([
      { kind: "said", text: "The page needs one big title.", thought: true },
      { kind: "said", text: "a".repeat(2000), thought: true },
    ]);
  });

  it("say nothing of a call refused", () => {
    expect(
      readAll(claudeReader(), [
        claudeSays(use("t1", "mcp__boardy__write", {})),
        result("t1", true),
      ]),
    ).toEqual([]);
  });

  it("stop a run that holds a tool it was not given", () => {
    expect(readAll(claudeReader(), [init(["mcp__boardy__write", "Bash"])])).toEqual([
      { kind: "strayed" },
    ]);
  });

  it("tell a connector out of reach", () => {
    expect(readAll(claudeReader(), [init([], "failed")])).toEqual([
      { kind: "ended", fault: "offline" },
    ]);
  });

  it.each([
    ["limit", { type: "rate_limit_event", rate_limit_info: { status: "rejected" } }],
    [
      "limit",
      { ...claudeSays({ type: "text", text: "You've hit your limit" }), error: "rate_limit" },
    ],
    [
      "signed-out",
      {
        ...claudeSays({ type: "text", text: "Please run /login" }),
        error: "authentication_failed",
      },
    ],
    ["offline", { type: "system", subtype: "api_retry", error: "unknown", error_status: null }],
    ["unknown", { type: "system", subtype: "api_retry", error: "server_error", error_status: 500 }],
  ] as const)("tell %s apart, at the end alone", (fault, line) => {
    expect(readAll(claudeReader(), [line, ends(true)])).toEqual([{ kind: "ended", fault }]);
    // Tried again, it went on.
    expect(readAll(claudeReader(), [line, ends(false)])).toEqual([{ kind: "ended", fault: null }]);
  });

  it("that are no line of its own say nothing", () => {
    for (const line of ["", "{", "null", '{"type":"later"}'])
      expect(claudeReader()(line)).toEqual([]);
  });
});

describe("Codex's lines", () => {
  const call = (status: string, server = "boardy") => ({
    type: status === "in_progress" ? "item.started" : "item.completed",
    item: {
      id: "item_5",
      type: "mcp_tool_call",
      server,
      tool: "write",
      arguments: { board: "b1", files: [{ path: "a.html", html: "<h1>Hi</h1>" }] },
      result: null,
      error: null,
      status,
    },
  });

  it("say its session, what it did once done, what it said, and its end", () => {
    const steps = readAll(readCodex, [
      { type: "thread.started", thread_id: "01a2b829-4f99-7531-9f49-acf2e517f6be" },
      { type: "turn.started" },
      { type: "item.started", item: { id: "item_1", type: "tool_call", tool: "exec" } },
      call("in_progress"),
      call("completed"),
      call("failed"),
      call("completed", "codex"),
      { type: "item.completed", item: { id: "item_6", type: "web_search", query: "x" } },
      {
        type: "item.completed",
        item: { id: "item_7", type: "agent_message", text: "Done.", phase: "final_answer" },
      },
      { type: "turn.completed", usage: { input_tokens: 34089, output_tokens: 194 } },
    ]);
    expect(steps).toEqual([
      { kind: "session", id: "01a2b829-4f99-7531-9f49-acf2e517f6be" },
      { kind: "did", tool: "write", screens: ["a.html"] },
      { kind: "said", text: "Done." },
      { kind: "ended", fault: null },
    ]);
  });

  it("stop a run that starts a command or changes a file", () => {
    for (const type of ["command_execution", "file_change"])
      expect(readAll(readCodex, [{ type: "item.started", item: { id: "i", type } }])).toEqual([
        { kind: "strayed" },
      ]);
  });

  it.each([
    ["You've hit your usage limit. Try again later.", "limit"],
    ["unexpected status 401 Unauthorized", "signed-out"],
    ["Your access token could not be refreshed. Please log in again.", "signed-out"],
    ["stream disconnected before completion: error sending request", "offline"],
    ["something else", "unknown"],
  ] as const)("read %p as %s", (message, fault) => {
    expect(codexFault(message)).toBe(fault);
    expect(readAll(readCodex, [{ type: "turn.failed", error: { message } }])).toEqual([
      { kind: "ended", fault },
    ]);
  });
});

describe("the screens a call names", () => {
  it("wherever its tool puts them, each once, a part left out", () => {
    expect(screensOf({ path: "home.html" })).toEqual(["home.html"]);
    expect(screensOf({ screens: ["a.html", 3, { path: "b.html" }] })).toEqual(["a.html"]);
    expect(
      screensOf({
        files: [{ path: "parts/nav.html" }, { path: "a.html" }, { path: "variables.css" }],
      }),
    ).toEqual(["a.html"]);
    expect(screensOf({ edits: [{ paths: ["a.html"] }, { paths: ["a.html", "b.html"] }] })).toEqual([
      "a.html",
      "b.html",
    ]);
    for (const other of [null, "a.html", 3, {}]) expect(screensOf(other)).toEqual([]);
  });
});
