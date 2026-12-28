import { describe, expect, it } from "bun:test";
import { claudeArguments, codexArguments, hostsOf } from "../src/arguments";
import { wordsFor } from "../src/instructions";

const connector = "https://boardy.design/api/mcp";
const boardId = "0b0e8c1e-6d0a-4a57-9f0f-3a3b6f1f0c11";
const links = ["https://example.com/pricing?a=1", "https://example.com/", "https://other.test/x"];
const after = (list: readonly string[], flag: string) => list[list.indexOf(flag) + 1];

describe("how Claude Code is started", () => {
  it("with the connector's tools alone, and no setting of the person's", () => {
    const list = claudeArguments({ connector, links: [], session: null });
    expect(after(list, "--tools")).toBe("");
    expect(list.slice(list.indexOf("--allowedTools") + 1)).toEqual(["mcp__boardy"]);
    expect(after(list, "--setting-sources")).toBe("");
    expect(JSON.parse(after(list, "--settings") ?? "")).toEqual({ showThinkingSummaries: true });
    expect(after(list, "--permission-mode")).toBe("dontAsk");
    expect(list).toContain("--strict-mcp-config");
    expect(list).not.toContain("--resume");
  });

  it("reads the hosts of the pages pasted, each once", () => {
    const list = claudeArguments({ connector, links, session: "s-1" });
    expect(after(list, "--tools")).toBe("WebFetch");
    expect(list.slice(-3)).toEqual([
      "mcp__boardy",
      "WebFetch(domain:example.com)",
      "WebFetch(domain:other.test)",
    ]);
    expect(after(list, "--resume")).toBe("s-1");
  });

  it("names the variable of the secret, for the program to fill in", () => {
    const config = JSON.parse(
      after(claudeArguments({ connector, links: [], session: null }), "--mcp-config") ?? "",
    );
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the program's own syntax.
    expect(config.mcpServers.boardy.headers.Authorization).toBe("Bearer ${BOARDY_LINK}");
  });
});

describe("how Codex is started", () => {
  it("reads nothing, runs nothing, and knows one connector", () => {
    const list = codexArguments({ connector, links: [], session: null }, "/data/agents");
    expect(after(list, "--sandbox")).toBe("read-only");
    expect(list).toContain("--ignore-user-config");
    for (const setting of [
      'approval_policy="never"',
      "features.shell_tool=false",
      "features.hooks=false",
      "features.apps=false",
      'web_search="disabled"',
      `mcp_servers.boardy.url="${connector}"`,
      'mcp_servers.boardy.bearer_token_env_var="BOARDY_LINK"',
    ])
      expect(list).toContain(setting);
    expect(list.at(-1)).toBe("-");
  });

  it("searches the hosts of the pages pasted, and goes on with its session", () => {
    const list = codexArguments({ connector, links, session: "t-1" }, "/data/agents");
    expect(list).toContain('tools.web_search={allowed_domains=["example.com","other.test"]}');
    expect(list.slice(-3)).toEqual(["resume", "t-1", "-"]);
  });
});

describe("a link pasted", () => {
  it("cannot write a rule of its own", () => {
    // A URL's host holds neither a bracket, a comma nor a quote.
    expect(hostsOf(["https://EXAMPLE.com:8443/),Bash(*)"])).toEqual(["example.com"]);
  });
});

describe("what an agent is told", () => {
  it("the person's words, the board, and the pages it may open", () => {
    const told = wordsFor({ boardId, words: "A page for my bakery", links }, false);
    expect(told.startsWith("A page for my bakery\n")).toBe(true);
    for (const said of [boardId, "context", '"References"', "A, B and C", ...links])
      expect(told).toContain(said);
  });

  it("STA-27: for a brief, to read, to draw nothing, and to answer with questions", () => {
    const told = wordsFor({ boardId, words: "A page for my bakery", links, brief: true }, false);
    expect(told.startsWith("A page for my bakery\n")).toBe(true);
    for (const said of [boardId, "move nothing", '"References"', '"understood"', ...links])
      expect(told).toContain(said);
    for (const said of ["Draw at once", "A, B and C"]) expect(told).not.toContain(said);
  });

  it("the board again and no more, once it knows the rest", () => {
    const told = wordsFor({ boardId, words: "Warmer", links: [] }, true);
    expect(told).toContain(boardId);
    expect(told).not.toContain("A, B and C");
  });
});
