import { describe, expect, it } from "bun:test";
import { localRunSchema } from "@app/types/modules/agents/local";
import { FORMER_PRODUCT } from "../src/addresses";
import { claudeArguments, codexArguments } from "../src/agents/arguments";
import { wordsFor } from "../src/agents/instructions";
import { claudeReader, readCodex } from "../src/agents/steps";
import {
  answered,
  claudeAsks,
  claudeFile,
  isFar,
  readClaudeTools,
  readCodexTools,
  toldOf,
} from "../src/agents/tools";

const ORIGIN = "https://boardy.design";
const connector = `${ORIGIN}/api/mcp`;
/** What must never leave the main process, nor stand in a program's arguments. */
const SECRET = "s3cr3t-value";

const CLAUDE_CONFIG = {
  projects: { "/work": { mcpServers: { "of-a-project": { command: "x" } } } },
  mcpServers: {
    github: {
      type: "http",
      url: "https://api.github.example/mcp",
      headers: { Authorization: `Bearer ${SECRET}` },
    },
    higgsfield: { type: "http", url: "https://mcp.higgsfield.example" },
    local: { command: "/opt/tool", args: ["--token", SECRET], env: { KEY: SECRET } },
    broken: { type: "http", url: "https://down.example" },
    // Filled in from a terminal's environment, which the app has not.
    expands: { type: "http", url: "https://a.example", headers: { "X-Key": `\${MY_KEY}` } },
    // Boardy itself, under its name or another.
    boardy: { type: "http", url: "https://elsewhere.example" },
    tableaux: { type: "http", url: connector },
    "a name; with more": { command: "x" },
    odd: "not a server",
  },
};
/** What `claude -p /mcp` prints first, of the servers far away. */
const CLAUDE_ANSWER = [
  "Warning: no stdin data received",
  JSON.stringify({
    type: "system",
    subtype: "init",
    mcp_servers: [
      { name: "github", status: "connected", source: "dynamic" },
      { name: "higgsfield", status: "needs-auth", source: "dynamic" },
      { name: "broken", status: "failed", source: "dynamic" },
    ],
  }),
].join("\n");

const server = (name: string, transport: object, more: object = {}) => ({
  name,
  enabled: true,
  disabled_reason: null,
  auth_status: "unsupported",
  transport,
  ...more,
});
const http = (url: string, more: object = {}) => ({
  type: "streamable_http",
  url,
  bearer_token_env_var: null,
  http_headers: null,
  env_http_headers: null,
  http_headers_helper: null,
  ...more,
});
const stdio = (command: string, more: object = {}) => ({
  type: "stdio",
  command,
  args: [],
  env: null,
  env_vars: [],
  cwd: null,
  ...more,
});
const CODEX_LIST = JSON.stringify([
  server("github", http("https://api.github.example/mcp", { http_headers: { "X-Key": SECRET } })),
  server("higgsfield", http("https://mcp.higgsfield.example"), { auth_status: "not_logged_in" }),
  server("local", stdio("/opt/tool", { args: ["serve"], env: { TOOL_KEY: SECRET } })),
  server("off", stdio("/opt/off"), { enabled: false }),
  server("boardy", http("https://elsewhere.example")),
  server("tableaux", http(connector)),
  // A key in the address itself would stand in the arguments.
  server("keyed", http(`https://a.example/mcp?key=${SECRET}`)),
  server("from-env", http("https://a.example", { bearer_token_env_var: "UNSET" })),
  server("runs-a-helper", http("https://a.example", { http_headers_helper: "/bin/helper" })),
  // It would change the program that is started, not its server.
  server("takes-over", stdio("/opt/tool", { env: { PATH: "/tmp" } })),
]);

const claudeTools = () => answered(readClaudeTools(CLAUDE_CONFIG, ORIGIN), CLAUDE_ANSWER);
const codexTools = () => readCodexTools(CODEX_LIST, {}, ORIGIN);
const named = <T extends { name: string }>(tools: readonly T[], name: string): T[] =>
  tools.filter((tool) => tool.name === name);

describe("what a page is told of the person's tools", () => {
  it("ASK-02: Claude Code's: those declared for every project, by their names and whether they answer", () => {
    expect(toldOf(claudeTools())).toEqual([
      { name: "github", state: "ready" },
      { name: "higgsfield", state: "signed-out" },
      { name: "local", state: "ready" },
    ]);
  });

  it("ASK-02: Codex's, those it can be given alone", () => {
    expect(toldOf(codexTools())).toEqual([
      { name: "github", state: "ready" },
      { name: "higgsfield", state: "signed-out" },
      { name: "local", state: "ready" },
    ]);
  });

  it("ASK-04: never an address, a command, a variable nor a key", () => {
    const told = JSON.stringify([toldOf(claudeTools()), toldOf(codexTools())]);
    for (const kept of [SECRET, "https", "/opt/tool", "TOOL_KEY", "Authorization", "--token"])
      expect(told).not.toContain(kept);
  });

  it("ASK-02: asked whether they answer, none that runs on the machine is started", () => {
    const far = readClaudeTools(CLAUDE_CONFIG, ORIGIN).filter(isFar);
    expect(far.map(({ name }) => name)).toEqual(["github", "higgsfield", "broken"]);
    const asked = claudeAsks("/data/tools.json");
    expect(asked).toContain("--strict-mcp-config");
    expect(asked[asked.indexOf("--mcp-config") + 1]).toBe("/data/tools.json");
    // Unread, an answer hides nothing of what was declared.
    expect(answered(far, "").map(({ name }) => name)).toEqual(["github", "higgsfield", "broken"]);
  });

  it("knows Boardy by any address it had, whatever the person called it", () => {
    const config = {
      mcpServers: {
        mine: { type: "http", url: connector },
        before: { type: "http", url: `${FORMER_PRODUCT}/api/mcp` },
        other: { type: "http", url: "https://tools.example/mcp" },
      },
    };
    expect(readClaudeTools(config, ORIGIN).map(({ name }) => name)).toEqual(["other"]);
  });

  it("nothing for a file or an answer that does not read", () => {
    expect(readClaudeTools("{", ORIGIN)).toEqual([]);
    expect(readClaudeTools(null, ORIGIN)).toEqual([]);
    expect(readCodexTools("error: no config", {}, ORIGIN)).toEqual([]);
  });
});

const after = (list: readonly string[], flag: string) => list[list.indexOf(flag) + 1];
const launch = { connector, links: [], session: null };

describe("what a run is given", () => {
  it("ASK-03: Claude Code has Boardy and the tool turned on, and still no other", () => {
    const tools = named(claudeTools(), "github");
    const list = claudeArguments({ ...launch, tools }, "/data/tools/run.json");
    expect(list).toContain("--strict-mcp-config");
    expect(list[list.indexOf("--mcp-config") + 2]).toBe("/data/tools/run.json");
    expect(after(list, "--permission-mode")).toBe("dontAsk");
    expect(list.slice(list.indexOf("--allowedTools") + 1)).toEqual(["mcp__boardy", "mcp__github"]);
    const file = JSON.parse(claudeFile(tools));
    expect(Object.keys(file.mcpServers)).toEqual(["github"]);
  });

  it("ASK-04: any program reads another's arguments, so none holds a key", () => {
    const claude = claudeArguments({ ...launch, tools: claudeTools() }, "/data/tools/run.json");
    const codex = codexArguments({ ...launch, tools: codexTools() }, "/data/agents");
    expect(claude.join(" ")).not.toContain(SECRET);
    expect(codex.join(" ")).not.toContain(SECRET);
    // Handed by the environment instead, under a name the arguments give.
    const [github] = named(codexTools(), "github");
    const [variable = ""] = Object.keys(github?.codex?.env ?? {});
    expect(github?.codex?.env).toEqual({ [variable]: SECRET });
    expect(codex).toContain(
      `mcp_servers.github.env_http_headers={${JSON.stringify("X-Key")}=${JSON.stringify(variable)}}`,
    );
    expect(codex).toContain('mcp_servers.local.env_vars=["TOOL_KEY"]');
  });

  it("ASK-04: two tools never take each other's key", () => {
    const own = (name: string, value: string) =>
      server(name, stdio("/opt/tool", { env: { API_KEY: value } }));
    const header = (name: string, value: string) =>
      server(name, http("https://a.example", { http_headers: { Key: value } }));
    const list = [own("one", "1"), own("two", "2"), own("same", "1"), header("a-b", "3")];
    const tools = readCodexTools(JSON.stringify([...list, header("a_b", "4")]), {}, ORIGIN);
    // One environment holds them all: the second value of a name has no place in it.
    expect(tools.map(({ name }) => name)).toEqual(["one", "same", "a-b", "a_b"]);
    const env = Object.assign({}, ...tools.map(({ codex }) => codex?.env));
    expect(Object.values(env).sort()).toEqual(["1", "3", "4"]);
  });

  it("ASK-05: its use is told by the tool's name alone", () => {
    const call = { type: "tool_use", id: "1", name: "mcp__github__search", input: { q: SECRET } };
    const line = { type: "assistant", message: { content: [call] } };
    expect(claudeReader(["github"])(JSON.stringify(line))).toEqual([
      { kind: "used", tool: "github" },
    ]);
    const item = {
      type: "mcp_tool_call",
      server: "github",
      tool: "search",
      arguments: { q: SECRET },
    };
    expect(readCodex(JSON.stringify({ type: "item.started", item }))).toEqual([
      { kind: "used", tool: "github" },
    ]);
  });

  it("ASK-03: Codex has Boardy and the tool turned on, the person's settings still left out", () => {
    const list = codexArguments({ ...launch, tools: named(codexTools(), "local") }, "/data/agents");
    expect(list).toContain("--ignore-user-config");
    expect(list).toContain('mcp_servers.local.command="/opt/tool"');
    expect(list).toContain('mcp_servers.local.default_tools_approval_mode="approve"');
    expect(list.join(" ")).not.toContain("mcp_servers.github");
    // Its own image tool stays shut: what it draws is a file nothing here may send.
    expect(list).toContain("features.image_generation=false");
  });

  it("a tool that was not turned on still stops the run", () => {
    const init = (tools: string[]) =>
      JSON.stringify({ type: "system", subtype: "init", session_id: "s", tools });
    const held = init(["mcp__boardy__write", "mcp__github__search"]);
    expect(claudeReader(["github"])(held)).toEqual([{ kind: "session", id: "s" }]);
    expect(claudeReader()(held)).toEqual([{ kind: "strayed" }]);
    expect(claudeReader(["git"])(held)).toEqual([{ kind: "strayed" }]);
  });

  it("the agent is told which it may use, and for what", () => {
    const asked = { boardId: "b", words: "A room", links: [] };
    expect(wordsFor({ ...asked, tools: ["github"] }, false)).toContain("github");
    expect(wordsFor({ ...asked, tools: ["github"] }, true)).toContain("github");
    expect(wordsFor(asked, false)).toContain("with its tools alone");
  });

  it("a page names a tool by its plain name alone, and an app or a page before this one still runs", () => {
    const input = {
      agent: "claude-code",
      organizationId: "o",
      boardId: "0b0e8c1e-6d0a-4a57-9f0f-3a3b6f1f0c11",
      words: "A room",
      links: [],
    };
    expect(localRunSchema.safeParse(input).success).toBe(true);
    expect(localRunSchema.safeParse({ ...input, tools: ["github"] }).success).toBe(true);
    for (const name of ["a b", "../x", "a.b", "", 'x"=1'])
      expect(localRunSchema.safeParse({ ...input, tools: [name] }).success).toBe(false);
  });
});
