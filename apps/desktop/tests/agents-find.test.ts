import { describe, expect, it } from "bun:test";
import { readClaudeStatus } from "@app/agents/program";
import {
  environmentOf,
  foldersOfShell,
  insideApps,
  knownFolders,
  readCodexStatus,
} from "../src/agents/find";

describe("where the programs are looked for", () => {
  it("the person's own folders, the newest Node first", () => {
    const folders = knownFolders("/Users/ana", ["v9.1.0", "v24.18.0", "v22.0.1"]);
    expect(folders[0]).toBe("/Users/ana/.local/bin");
    expect(folders.slice(-3)).toEqual([
      "/Users/ana/.nvm/versions/node/v24.18.0/bin",
      "/Users/ana/.nvm/versions/node/v22.0.1/bin",
      "/Users/ana/.nvm/versions/node/v9.1.0/bin",
    ]);
  });

  it("the apps that carry Codex, and none for Claude Code", () => {
    expect(insideApps("codex", "/Users/ana")[0]).toBe(
      "/Applications/Codex.app/Contents/Resources/codex",
    );
    expect(insideApps("claude", "/Users/ana")).toEqual([]);
  });

  it("the terminal's PATH, whatever the person's scripts print before it", () => {
    expect(
      foldersOfShell("Welcome!\nPATH=/old\nHOME=/Users/ana\nPATH=/a/bin:relative::/b\n"),
    ).toEqual(["/a/bin", "/b"]);
    expect(foldersOfShell("")).toEqual([]);
  });
});

describe("the environment of a program", () => {
  it("holds what it needs, its own folder first, and no secret of the person's", () => {
    expect(
      environmentOf(
        { HOME: "/Users/ana", PATH: "/x", ANTHROPIC_API_KEY: "sk", AWS_SECRET_ACCESS_KEY: "s" },
        ["/node/bin", "/usr/bin"],
      ),
    ).toEqual({ HOME: "/Users/ana", PATH: "/node/bin:/usr/bin:/bin:/usr/sbin:/sbin" });
  });
});

describe("what a program says of itself", () => {
  it("Claude Code: its plan, and nothing of the person", () => {
    const said = {
      loggedIn: true,
      authMethod: "claude.ai",
      email: "ana@example.test",
      orgName: "Ana",
      subscriptionType: "max",
    };
    expect(readClaudeStatus(JSON.stringify(said))).toEqual({ state: "ready", plan: "max" });
    expect(readClaudeStatus('{"loggedIn":true,"subscriptionType":null}')).toEqual({
      state: "ready",
      plan: null,
    });
    expect(readClaudeStatus('{"loggedIn":true,"subscriptionType":"<b>max</b>"}').plan).toBeNull();
    expect(readClaudeStatus('{"loggedIn":false,"authMethod":"none"}')).toEqual({
      state: "signed-out",
      plan: null,
    });
  });

  it("Codex: ChatGPT is a plan, a key is not, and is never repeated", () => {
    expect(readCodexStatus("Logged in using ChatGPT\n")).toEqual({
      state: "ready",
      plan: "ChatGPT",
    });
    expect(readCodexStatus("Logged in using an API key - sk-proj-***ABCDE")).toEqual({
      state: "ready",
      plan: null,
    });
    expect(readCodexStatus("Not logged in")).toEqual({ state: "signed-out", plan: null });
  });

  it("nothing that is understood: it is there, and a run tells the rest", () => {
    expect(readClaudeStatus("error: unknown command")).toEqual({ state: "ready", plan: null });
    expect(readCodexStatus("")).toEqual({ state: "ready", plan: null });
  });
});
