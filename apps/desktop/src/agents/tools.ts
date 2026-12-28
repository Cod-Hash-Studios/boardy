import { createHash } from "node:crypto";
import { SERVER } from "@app/agents/arguments";
import { LOCAL_TOOL_NAME, type LocalTool } from "@app/types/modules/agents/local";
import { z } from "zod";
import { FORMER_PRODUCT } from "../addresses";

/**
 * The tools the person gave their own agent, the MCP servers declared in it (docs/desktop.md,
 * "Agents of the machine"): read from what the program holds and says. Their addresses, commands
 * and keys stay in the main process: a page is told a name and a state.
 */

export interface Tool extends LocalTool {
  /** What it is, as one value: the person agreed to this, not to its name. */
  readonly seal: string;
  /** The server as Claude Code's own file declares it. */
  readonly claude?: object;
  /** The same for Codex: what its arguments say, and the keys its environment holds. */
  readonly codex?: {
    /** TOML, by the name of each setting. */
    readonly settings: Readonly<Record<string, string>>;
    readonly env: Readonly<Record<string, string>>;
  };
}

export const toldOf = (tools: readonly Tool[]): LocalTool[] =>
  tools.map(({ name, state }) => ({ name, state }));

const sealOf = (server: object) =>
  createHash("sha256").update(JSON.stringify(server)).digest("hex");

/** Boardy is given already, by a link of its own, whatever the person called it. */
function isBoardy(name: string, url: string | undefined, origin: string): boolean {
  const at = url === undefined ? undefined : URL.parse(url)?.origin;
  return name === SERVER || at === origin || at === FORMER_PRODUCT;
}

const claudeServer = z.looseObject({ url: z.string().optional(), command: z.string().optional() });
const claudeConfig = z.object({ mcpServers: z.record(z.string(), z.unknown()) });

/**
 * Claude Code's, those of every project: `mcpServers` of its `.claude.json`
 * (code.claude.com/docs/en/mcp, "MCP installation scopes").
 */
export function readClaudeTools(config: unknown, origin: string): Tool[] {
  const read = claudeConfig.safeParse(config);
  if (!read.success) return [];
  return Object.entries(read.data.mcpServers).flatMap(([name, value]): Tool[] => {
    const server = claudeServer.safeParse(value).data;
    if (!server || !LOCAL_TOOL_NAME.test(name) || isBoardy(name, server.url, origin)) return [];
    if (!server.url && !server.command) return [];
    // Filled in from the terminal's environment, which this app has not.
    if (JSON.stringify(server).includes("${")) return [];
    return [{ name, state: "ready", seal: sealOf(server), claude: server }];
  });
}

/** Those far away, which alone may want a sign-in: one of the machine is started only by a run. */
export const isFar = ({ claude }: Tool): boolean => claude !== undefined && "url" in claude;

/**
 * Asks Claude Code what the servers of a file answer, with no model called: `/mcp` alone, whose
 * first line gives each one's status (code.claude.com/docs/en/commands, `/mcp`; agent-sdk/mcp,
 * "Error handling"). `claude mcp list` would start every server of the machine to say it.
 */
export const claudeAsks = (file: string): string[] => [
  "-p",
  "/mcp",
  "--output-format",
  "stream-json",
  "--verbose",
  "--no-session-persistence",
  "--strict-mcp-config",
  "--mcp-config",
  file,
  "--setting-sources",
  "",
];

const statusLine = z.object({
  subtype: z.literal("init"),
  mcp_servers: z.array(z.object({ name: z.string(), status: z.string() })),
});

/** The same tools once their servers answered: one that did not is left out. */
export function answered(tools: readonly Tool[], printed: string): Tool[] {
  const statuses = new Map(
    printed.split("\n").flatMap((line) => {
      try {
        const read = statusLine.safeParse(JSON.parse(line)).data;
        return read?.mcp_servers.map(({ name, status }) => [name, status] as const) ?? [];
      } catch {
        return [];
      }
    }),
  );
  return tools.flatMap((tool) => {
    const status = statuses.get(tool.name);
    if (status === "failed" || status === "disabled") return [];
    return [status === "needs-auth" ? { ...tool, state: "signed-out" as const } : tool];
  });
}

/** The file a run of Claude Code reads its tools from, beside Boardy's. */
export const claudeFile = (tools: readonly Tool[]): string =>
  JSON.stringify({
    mcpServers: Object.fromEntries(tools.map(({ name, claude }) => [name, claude])),
  });

const texts = z.record(z.string(), z.string()).nullish();
const codexServer = z.object({
  name: z.string(),
  enabled: z.boolean(),
  auth_status: z.string().nullish(),
  transport: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("streamable_http"),
      url: z.string(),
      bearer_token_env_var: z.string().nullish(),
      http_headers: texts,
      env_http_headers: texts,
      http_headers_helper: z.unknown(),
    }),
    z.object({
      type: z.literal("stdio"),
      command: z.string(),
      args: z.array(z.string()).nullish(),
      env: texts,
      env_vars: z.array(z.unknown()).nullish(),
      cwd: z.string().nullish(),
    }),
  ]),
});
type CodexServer = z.infer<typeof codexServer>;

/** `-c` takes TOML, of which a JSON string or array is a part; a table is written by hand. */
const toml = (value: string | readonly string[]) => JSON.stringify(value);
const table = (entries: readonly (readonly [string, string])[]) =>
  `{${entries.map(([key, value]) => `${toml(key)}=${toml(value)}`).join(",")}}`;

/** What the environment already means to the program, or to whatever it starts. */
const TAKEN =
  /^(?:PATH|HOME|USER|SHELL|TMPDIR|LANG|LC_|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_|NODE_|DYLD_|LD_|CODEX|OPENAI|BOARDY)/;

/**
 * A server written again as Codex's arguments, its keys left to the environment
 * (learn.chatgpt.com/docs/extend/mcp, `env_vars` and `env_http_headers`); `null` for one that
 * cannot be, whose key would stand where any program reads it.
 */
function codexSettings(
  { name, transport }: CodexServer,
  outside: Readonly<Record<string, string | undefined>>,
): Tool["codex"] | null {
  const env: Record<string, string> = {};
  const at = `mcp_servers.${name}`;
  if (transport.type === "stdio") {
    const { command, args, cwd, env_vars } = transport;
    if (env_vars?.length) return null;
    const own = Object.entries(transport.env ?? {});
    if (own.some(([variable]) => TAKEN.test(variable))) return null;
    for (const [variable, value] of own) env[variable] = value;
    return {
      env,
      settings: {
        [`${at}.command`]: toml(command),
        ...(args?.length ? { [`${at}.args`]: toml(args) } : {}),
        ...(cwd ? { [`${at}.cwd`]: toml(cwd) } : {}),
        ...(own.length ? { [`${at}.env_vars`]: toml(own.map(([variable]) => variable)) } : {}),
      },
    };
  }
  const { url, bearer_token_env_var: bearer, http_headers_helper: helper } = transport;
  const address = URL.parse(url);
  if (!address || address.search || address.username || address.password || helper) return null;
  const headers: [string, string][] = [];
  for (const [header, value] of Object.entries(transport.http_headers ?? {})) {
    const variable = `BOARDY_TOOL_${sealOf({ name }).slice(0, 12).toUpperCase()}_${headers.length}`;
    env[variable] = value;
    headers.push([header, variable]);
  }
  for (const variable of [bearer, ...Object.values(transport.env_http_headers ?? {})]) {
    if (!variable) continue;
    const value = outside[variable];
    if (!value || TAKEN.test(variable)) return null;
    env[variable] = value;
  }
  headers.push(...Object.entries(transport.env_http_headers ?? {}));
  return {
    env,
    settings: {
      [`${at}.url`]: toml(url),
      ...(bearer ? { [`${at}.bearer_token_env_var`]: toml(bearer) } : {}),
      ...(headers.length ? { [`${at}.env_http_headers`]: table(headers) } : {}),
    },
  };
}

/** Codex's, from `codex mcp list --json`, which starts none of them. `outside`: this app's environment. */
export function readCodexTools(
  printed: string,
  outside: Readonly<Record<string, string | undefined>>,
  origin: string,
): Tool[] {
  let said: unknown;
  try {
    said = JSON.parse(printed);
  } catch {
    return [];
  }
  if (!Array.isArray(said)) return [];
  /** One environment holds every tool's keys: a name has one value in it. */
  const held = new Map<string, string>();
  return said.flatMap((one): Tool[] => {
    // One of a form unknown is left out, alone.
    const server = codexServer.safeParse(one).data;
    if (!server?.enabled || !LOCAL_TOOL_NAME.test(server.name)) return [];
    const { name, transport, auth_status } = server;
    if (isBoardy(name, "url" in transport ? transport.url : undefined, origin)) return [];
    const codex = codexSettings(server, outside);
    if (!codex) return [];
    const keys = Object.entries(codex.env);
    if (keys.some(([variable, value]) => (held.get(variable) ?? value) !== value)) return [];
    for (const [variable, value] of keys) held.set(variable, value);
    const state = auth_status === "not_logged_in" ? "signed-out" : "ready";
    return [{ name, state, seal: sealOf(transport), codex }];
  });
}
