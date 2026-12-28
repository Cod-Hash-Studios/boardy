import type { LocalAgent } from "@app/types/modules/agents/local";
import { z } from "zod";

/** Where the two programs are, and what they say of themselves: read from plain values. */

export type Program = "claude" | "codex";
type Status = Pick<LocalAgent, "state" | "plan">;

/** An app opened from the Finder has none of the terminal's PATH, so these are looked in first. */
export function knownFolders(home: string, nodeVersions: readonly string[]): string[] {
  const newestFirst = nodeVersions.toSorted((a, b) => b.localeCompare(a, "en", { numeric: true }));
  return [
    `${home}/.local/bin`,
    `${home}/.claude/local`,
    "/opt/homebrew/bin",
    "/usr/local/bin",
    `${home}/.bun/bin`,
    `${home}/.volta/bin`,
    ...newestFirst.map((version) => `${home}/.nvm/versions/node/${version}/bin`),
  ];
}

/** The apps that carry the program inside them, looked in last: a person's own install is newer. */
export function insideApps(program: Program, home: string): string[] {
  if (program === "claude") return [];
  return ["/Applications", `${home}/Applications`].flatMap((folder) => [
    `${folder}/Codex.app/Contents/Resources/codex`,
    `${folder}/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`,
  ]);
}

/** The folders of the login shell's PATH, from what `env` printed after the person's own scripts. */
export function foldersOfShell(printed: string): string[] {
  const line = printed.split("\n").findLast((text) => text.startsWith("PATH="));
  return (line?.slice("PATH=".length).split(":") ?? []).filter((folder) => folder.startsWith("/"));
}

/** What a run may need of the person's environment, and nothing that holds a secret. */
const KEPT = [
  "HOME",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "LANG",
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
];

/** `folders` come first: a program that is a script finds its `node` beside itself. */
export function environmentOf(
  env: Readonly<Record<string, string | undefined>>,
  folders: readonly string[],
): Record<string, string> {
  const kept = KEPT.flatMap((name) => {
    const value = env[name];
    return value === undefined ? [] : [[name, value]];
  });
  const path = [...new Set([...folders, "/usr/bin", "/bin", "/usr/sbin", "/sbin"])].join(":");
  return { ...Object.fromEntries(kept), PATH: path };
}

/** Installed, and silent on the rest: a run says what is wrong, if anything is. */
const UNSAID: Status = { state: "ready", plan: null };

const claudeStatusSchema = z.object({
  loggedIn: z.boolean(),
  subscriptionType: z
    .string()
    .regex(/^[\w .-]{1,40}$/)
    .nullish()
    .catch(null),
});

/** `claude auth status --json`, of which the address and the organization are never read. */
export function readClaudeStatus(printed: string): Status {
  let said: unknown;
  try {
    said = JSON.parse(printed);
  } catch {
    return UNSAID;
  }
  const status = claudeStatusSchema.safeParse(said);
  if (!status.success) return UNSAID;
  if (!status.data.loggedIn) return { state: "signed-out", plan: null };
  return { state: "ready", plan: status.data.subscriptionType ?? null };
}

/** `codex login status`, whose line on a key shows part of it: only ChatGPT's is a plan. */
export function readCodexStatus(printed: string): Status {
  if (/not logged in/i.test(printed)) return { state: "signed-out", plan: null };
  return { state: "ready", plan: /logged in using chatgpt/i.test(printed) ? "ChatGPT" : null };
}
