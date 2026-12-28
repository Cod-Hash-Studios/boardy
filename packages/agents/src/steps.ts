import { LOCAL_RUN_LIMITS, type LocalRunFault } from "@app/types/modules/agents/local";
import { z } from "zod";
import { SERVER } from "./arguments";

/** What each agent says as it works, read into the few things a page shows of it. */

export type Step =
  | { readonly kind: "session"; readonly id: string }
  | { readonly kind: "did"; readonly tool: string; readonly screens: readonly string[] }
  | { readonly kind: "used"; readonly tool: string }
  | { readonly kind: "said"; readonly text: string; readonly thought?: true }
  | { readonly kind: "ended"; readonly fault: LocalRunFault | null }
  /** It waits for a place among the runs of a machine it shares, then has one. */
  | { readonly kind: "queued"; readonly waits: boolean }
  /** It holds, or used, a tool it was not given: its run stops there. */
  | { readonly kind: "strayed" };

/** One line of a program's output. A line of a form unknown says nothing. */
export type Reader = (line: string) => Step[];

const SCREENS_NAMED = 20;

/** The screens a call of the connector names (`apps/api/src/mcp/`): their files, parts left out. */
export function screensOf(input: unknown): string[] {
  const named = z
    .object({
      path: z.unknown(),
      paths: z.array(z.unknown()).catch([]),
      screens: z.array(z.unknown()).catch([]),
      files: z.array(z.object({ path: z.unknown() })).catch([]),
      edits: z.array(z.object({ paths: z.array(z.unknown()).catch([]) })).catch([]),
    })
    .partial()
    .safeParse(input);
  if (!named.success) return [];
  const { path, paths = [], screens = [], files = [], edits = [] } = named.data;
  const found = [path, ...paths, ...screens, ...files.map((file) => file.path)]
    .concat(edits.flatMap((edit) => edit.paths))
    .filter((name): name is string => typeof name === "string" && /^[^/]+\.html$/.test(name));
  return [...new Set(found)].slice(0, SCREENS_NAMED);
}

export const said = (text: string): Step[] =>
  text.trim() ? [{ kind: "said", text: text.trim() }] : [];

function parse(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

const PREFIX = `mcp__${SERVER}__`;

/** Claude Code's own words for an answer refused (code.claude.com/docs/en/headless). */
const CLAUDE_FAULTS: Readonly<Record<string, LocalRunFault>> = {
  authentication_failed: "signed-out",
  oauth_org_not_allowed: "signed-out",
  account_on_hold: "signed-out",
  billing_error: "limit",
  rate_limit: "limit",
};

const claudeLine = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("system"),
    subtype: z.string(),
    session_id: z.string().optional(),
    tools: z.array(z.string()).optional(),
    mcp_servers: z.array(z.object({ name: z.string(), status: z.string() })).optional(),
    error: z.string().optional(),
    error_status: z.number().nullish(),
  }),
  z.object({
    type: z.literal("assistant"),
    error: z.string().optional(),
    message: z.object({ content: z.array(z.looseObject({ type: z.string() })) }),
  }),
  z.object({
    type: z.literal("user"),
    message: z.object({
      content: z.union([z.string(), z.array(z.looseObject({ type: z.string() }))]),
    }),
  }),
  z.object({
    type: z.literal("rate_limit_event"),
    rate_limit_info: z.object({ status: z.string() }),
  }),
  z.object({ type: z.literal("result"), is_error: z.boolean() }),
]);

const toolUse = z.object({ id: z.string(), name: z.string(), input: z.unknown().optional() });
const toolResult = z.object({ tool_use_id: z.string(), is_error: z.boolean().nullish() });
const textBlock = z.object({ text: z.string() });
const thinkingBlock = z.object({ thinking: z.string() });

/** Empty where the program keeps its thinking to itself. */
function thought(block: unknown): Step[] {
  const text = thinkingBlock.safeParse(block).data?.thinking.trim();
  return text
    ? [{ kind: "said", text: text.slice(0, LOCAL_RUN_LIMITS.thought), thought: true }]
    : [];
}

/** `claude -p --output-format stream-json`, line by line. `given`: the person's tools turned on. */
export function claudeReader(given: readonly string[] = []): Reader {
  const ownOf = (tool: string) => given.find((name) => tool.startsWith(`mcp__${name}__`));
  const calls = new Map<string, Step>();
  /** What the program last said was wrong: only its last line tells whether it got over it. */
  let wrong: LocalRunFault = "unknown";
  return (line) => {
    const read = claudeLine.safeParse(parse(line));
    if (!read.success) return [];
    const event = read.data;
    switch (event.type) {
      case "system": {
        if (event.subtype === "api_retry")
          wrong =
            event.error_status == null
              ? "offline"
              : (CLAUDE_FAULTS[event.error ?? ""] ?? "unknown");
        if (event.subtype !== "init") return [];
        const stray = event.tools?.some(
          (tool) => !tool.startsWith(PREFIX) && tool !== "WebFetch" && !ownOf(tool),
        );
        if (stray) return [{ kind: "strayed" }];
        const connector = event.mcp_servers?.find(({ name }) => name === SERVER);
        if (connector?.status === "failed" || connector?.status === "needs-auth")
          return [{ kind: "ended", fault: "offline" }];
        return event.session_id ? [{ kind: "session", id: event.session_id }] : [];
      }
      case "rate_limit_event":
        if (event.rate_limit_info.status === "rejected") wrong = "limit";
        return [];
      case "assistant": {
        // The program's own sentence on a fault, which the run's end tells in the product's words.
        if (event.error) {
          if (wrong === "unknown") wrong = CLAUDE_FAULTS[event.error] ?? "unknown";
          return [];
        }
        return event.message.content.flatMap((block): Step[] => {
          if (block.type === "text") return said(textBlock.safeParse(block).data?.text ?? "");
          if (block.type === "thinking") return thought(block);
          const call = block.type === "tool_use" ? toolUse.safeParse(block).data : undefined;
          if (call?.name.startsWith(PREFIX))
            calls.set(call.id, {
              kind: "did",
              tool: call.name.slice(PREFIX.length),
              screens: screensOf(call.input),
            });
          // Said as it begins: a picture takes a minute to come.
          const own = call && ownOf(call.name);
          return own ? [{ kind: "used", tool: own }] : [];
        });
      }
      case "user": {
        const { content } = event.message;
        if (typeof content === "string") return [];
        return content.flatMap((block): Step[] => {
          const result =
            block.type === "tool_result" ? toolResult.safeParse(block).data : undefined;
          const done = result && calls.get(result.tool_use_id);
          if (!result || !done) return [];
          calls.delete(result.tool_use_id);
          return result.is_error ? [] : [done];
        });
      }
      case "result":
        return [{ kind: "ended", fault: event.is_error ? wrong : null }];
    }
  };
}

/** Codex names no fault of its own: its sentences are read. */
export function codexFault(text: string): LocalRunFault {
  if (/usage limit|rate limit|quota|too many requests|\b429\b|credits/i.test(text)) return "limit";
  if (
    /\b401\b|unauthorized|not logged in|log ?in again|sign(ed)? ?(in|out)|refresh token/i.test(text)
  )
    return "signed-out";
  if (/stream disconnected|error sending request|connect|network|dns|timed? ?out/i.test(text))
    return "offline";
  return "unknown";
}

const codexItem = z.object({
  type: z.string(),
  text: z.string().optional(),
  server: z.string().optional(),
  tool: z.string().optional(),
  arguments: z.unknown().optional(),
  status: z.string().optional(),
});
const codexLine = z.discriminatedUnion("type", [
  z.object({ type: z.literal("thread.started"), thread_id: z.string() }),
  z.object({ type: z.literal("item.started"), item: codexItem }),
  z.object({ type: z.literal("item.completed"), item: codexItem }),
  z.object({ type: z.literal("turn.completed") }),
  z.object({ type: z.literal("turn.failed"), error: z.object({ message: z.string() }) }),
]);

/** `codex exec --json`, line by line. */
export const readCodex: Reader = (line) => {
  const read = codexLine.safeParse(parse(line));
  if (!read.success) return [];
  const event = read.data;
  switch (event.type) {
    case "thread.started":
      return [{ kind: "session", id: event.thread_id }];
    case "turn.completed":
      return [{ kind: "ended", fault: null }];
    case "turn.failed":
      return [{ kind: "ended", fault: codexFault(event.error.message) }];
    default: {
      const { item } = event;
      if (item.type === "command_execution" || item.type === "file_change")
        return [{ kind: "strayed" }];
      const isOwn = item.type === "mcp_tool_call" && item.server && item.server !== SERVER;
      if (event.type === "item.started")
        return isOwn && item.server ? [{ kind: "used", tool: item.server }] : [];
      if (item.type === "agent_message") return said(item.text ?? "");
      if (item.type !== "mcp_tool_call" || item.server !== SERVER || item.status !== "completed")
        return [];
      return [{ kind: "did", tool: item.tool ?? "", screens: screensOf(item.arguments) }];
    }
  }
};
