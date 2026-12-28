/**
 * How each program is started (docs/desktop.md, "Agents of the machine"; docs/features/hosted/): the connector's tools,
 * the pages pasted, and nothing of the person's machine or settings. Any program reads another's
 * arguments, so none holds a word of the person's, nor a secret.
 */

/** A tool of the person's own, as a program is told of it. */
export interface GivenTool {
  readonly name: string;
  /** What Codex's arguments say of it, TOML by the name of each setting. */
  readonly codex?: { readonly settings: Readonly<Record<string, string>> };
}

/** The variable of the run's environment that holds the link's secret. */
export const LINK_VARIABLE = "BOARDY_LINK";
/** The connector's name to the agent, which begins the name of each of its tools. */
export const SERVER = "boardy";

export interface Launch {
  /** The connector's address. */
  readonly connector: string;
  readonly links: readonly string[];
  /** The program's own session, to go on with; `null` begins one. */
  readonly session: string | null;
  /** Those of the person's own turned on for this run, and no other. */
  readonly tools?: readonly GivenTool[];
}

/** The narrowest rule either program knows is a host, not a page. */
export const hostsOf = (links: readonly string[]): string[] => [
  ...new Set(links.map((link) => new URL(link).hostname)),
];

/** `file` holds the person's tools (`claudeFile()`), whose keys no argument may show. */
export function claudeArguments(
  { connector, links, session, tools = [] }: Launch,
  file?: string,
): string[] {
  const server = {
    type: "http",
    url: connector,
    // Filled in by the program, from its environment.
    headers: { Authorization: `Bearer \${${LINK_VARIABLE}}` },
  };
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--strict-mcp-config",
    "--mcp-config",
    JSON.stringify({ mcpServers: { [SERVER]: server } }),
    ...(file ? [file] : []),
    // No settings, so no hook, no permission and no plugin of the person's.
    "--setting-sources",
    "",
    // Its thinking summed up, which a page shows folded: left out, each block of it comes empty.
    "--settings",
    JSON.stringify({ showThinkingSummaries: true }),
    "--disable-slash-commands",
    "--no-chrome",
    // Whatever is not allowed below is refused, with no one to ask.
    "--permission-mode",
    "dontAsk",
    ...(session === null ? [] : ["--resume", session]),
    // Of its own tools: none, or the one that reads a page.
    "--tools",
    links.length ? "WebFetch" : "",
    "--allowedTools",
    `mcp__${SERVER}`,
    ...tools.map(({ name }) => `mcp__${name}`),
    ...hostsOf(links).map((host) => `WebFetch(domain:${host})`),
  ];
}

/** What `--setting-sources` leaves on: the person's memory, instructions and connectors. */
export const CLAUDE_ENVIRONMENT = {
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  CLAUDE_CODE_DISABLE_ARTIFACT: "1",
  ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  ENABLE_TOOL_SEARCH: "false",
  DISABLE_AUTOUPDATER: "1",
  // Ten tries, by default, are minutes of silence with no network.
  CLAUDE_CODE_MAX_RETRIES: "4",
  // A longer answer is left in a file, which this agent cannot open.
  MAX_MCP_OUTPUT_TOKENS: "100000",
} as const;

/** Everything Codex can do beside talking to a connector. */
const CODEX_OFF = [
  "apps",
  "browser_use",
  "browser_use_external",
  "computer_use",
  "goals",
  "hooks",
  "image_generation",
  "in_app_browser",
  "memories",
  "multi_agent",
  "multi_agent_v2",
  "plugins",
  "remote_plugin",
  "shell_snapshot",
  "shell_tool",
  "skill_mcp_dependency_install",
  "sleep_tool",
  "tool_suggest",
  "unified_exec",
  "view_image",
  "workspace_dependencies",
];

/** `folder` is an empty one. `-c` takes TOML, of which a JSON string or array is a part. */
export function codexArguments(
  { connector, links, session, tools = [] }: Launch,
  folder: string,
): string[] {
  const settings: Record<string, unknown> = {
    approval_policy: "never",
    project_doc_max_bytes: 0,
    "agents.enabled": false,
    "skills.include_instructions": false,
    "skills.bundled.enabled": false,
    ...Object.fromEntries(CODEX_OFF.map((feature) => [`features.${feature}`, false])),
    [`mcp_servers.${SERVER}.url`]: connector,
    [`mcp_servers.${SERVER}.bearer_token_env_var`]: LINK_VARIABLE,
    [`mcp_servers.${SERVER}.default_tools_approval_mode`]: "approve",
    [`mcp_servers.${SERVER}.required`]: true,
    web_search: links.length ? "live" : "disabled",
  };
  return [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--ignore-user-config",
    "--ignore-rules",
    "--sandbox",
    "read-only",
    "-C",
    folder,
    ...Object.entries(settings).flatMap(([name, value]) => [
      "-c",
      `${name}=${JSON.stringify(value)}`,
    ]),
    ...tools.flatMap(({ name, codex }) => [
      ...Object.entries(codex?.settings ?? {}).flatMap(([at, value]) => ["-c", `${at}=${value}`]),
      "-c",
      `mcp_servers.${name}.default_tools_approval_mode="approve"`,
    ]),
    ...(links.length
      ? ["-c", `tools.web_search={allowed_domains=${JSON.stringify(hostsOf(links))}}`]
      : []),
    ...(session === null ? [] : ["resume", session]),
    // The words come by the standard input.
    "-",
  ];
}
