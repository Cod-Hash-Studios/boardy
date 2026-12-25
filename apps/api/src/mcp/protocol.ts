import type { z } from "zod";
import { isObject } from "../common/is-object";
import { at, type Content, quoted, type Tool, ToolRefusal, text } from "./tool";

/**
 * The Model Context Protocol's Streamable HTTP transport, the part a connector of tools needs
 * (`docs/features/agents/agent-links.md`, "The connector"): JSON-RPC 2.0, one message a POST, each request answered as
 * JSON, no session and no stream kept open. A client asks again for what it needs; nothing here
 * outlives the request.
 */

/** The revisions spoken, the newest first: a client asking for one of them gets it, another the newest. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;

/** JSON-RPC 2.0's codes (its §5.1). */
export const RPC_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
} as const;

type Id = string | number;

export type RpcAnswer =
  | { jsonrpc: "2.0"; id: Id; result: unknown }
  | { jsonrpc: "2.0"; id: Id | null; error: { code: number; message: string } };

export const rpcError = (id: Id | null, code: number, message: string): RpcAnswer => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

export interface Served {
  name: string;
  title: string;
  version: string;
  /** What an agent reads once, as the session opens. */
  instructions: string;
  /** The tools the caller's link opens, in the order they are listed. */
  tools: readonly Tool[];
  /** Runs one tool on its arguments, already parsed by its schema. */
  call(tool: Tool, input: unknown): Promise<Content[]>;
  /** A fault of ours while a tool ran: reported, and said to the agent in one sentence. */
  fault(tool: string, error: unknown): void;
}

const oneOf = (values: readonly unknown[]) =>
  values.length < 2 ? String(values[0]) : `${values.slice(0, -1).join(", ")} or ${values.at(-1)}`;

/** One argument refused: its path as the agent wrote it, what it gave, and what is taken there. */
function refusedArgument(issue: z.core.$ZodIssue, given: unknown): string {
  const path = issue.path.join(".");
  if (!path) return issue.message;
  const value = at(given, issue.path);
  const taken =
    issue.code === "invalid_value"
      ? issue.values
      : issue.code === "invalid_union" && "options" in issue && Array.isArray(issue.options)
        ? issue.options
        : null;
  if (value === undefined) return `${path} is missing${taken ? `; use ${oneOf(taken)}` : ""}`;
  if (taken) return `${path}: ${quoted(value)} is not taken; use ${oneOf(taken)}`;
  return `${path}: ${issue.message} (given ${quoted(value)})`;
}

/** Past it, one mistake made on every line of a batch would be said on every line of the answer. */
const REFUSED_SAID = 8;

/** What a schema refused in `given`, by each argument's path. */
export function refusedArguments(issues: readonly z.core.$ZodIssue[], given: unknown): string {
  const said = issues.slice(0, REFUSED_SAID).map((issue) => refusedArgument(issue, given));
  if (issues.length > REFUSED_SAID) said.push(`and ${issues.length - REFUSED_SAID} more`);
  return said.join("; ");
}

async function callTool(served: Served, params: unknown): Promise<unknown | { refused: string }> {
  if (!isObject(params) || typeof params.name !== "string") return { refused: "name is required" };
  const tool = served.tools.find((one) => one.name === params.name);
  if (!tool) return { refused: `Unknown tool: ${params.name}` };
  const parsed = tool.input.safeParse(params.arguments ?? {});
  if (!parsed.success) {
    const said = refusedArguments(parsed.error.issues, params.arguments ?? {});
    // The agent reads it and corrects its call: a tool's own error, never the protocol's.
    return { content: [text(`Invalid arguments. ${said}`)], isError: true };
  }
  try {
    return { content: await served.call(tool, parsed.data) };
  } catch (error) {
    if (error instanceof ToolRefusal) return { content: [text(error.message)], isError: true };
    served.fault(tool.name, error);
    return { content: [text("Boardy could not do this just now. Try again.")], isError: true };
  }
}

/**
 * One message in, its answer out: `null` for a notification or a client's own answer, which the
 * transport acknowledges with no body.
 */
export async function answer(served: Served, message: unknown): Promise<RpcAnswer | null> {
  if (!isObject(message) || message.jsonrpc !== "2.0") {
    return rpcError(null, RPC_ERRORS.invalidRequest, "Not a JSON-RPC 2.0 message");
  }
  const { id, method, params } = message;
  if (typeof method !== "string") return null;
  if (typeof id !== "string" && typeof id !== "number") return null;
  // A notification sent with an id by a client that numbers everything: acknowledged, never an
  // error, which some clients read as a failed handshake.
  if (method.startsWith("notifications/")) return { jsonrpc: "2.0", id, result: {} };
  switch (method) {
    case "initialize": {
      const asked = isObject(params) ? params.protocolVersion : undefined;
      const spoken = PROTOCOL_VERSIONS.find((version) => version === asked);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: spoken ?? PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: served.name, title: served.title, version: served.version },
          instructions: served.instructions,
        },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: served.tools.map((tool) => ({
            name: tool.name,
            title: tool.title,
            description: tool.description,
            inputSchema: tool.schema,
            annotations: {
              readOnlyHint: tool.needs === "read",
              destructiveHint: false,
              openWorldHint: false,
            },
          })),
        },
      };
    case "tools/call": {
      const result = await callTool(served, params);
      if (isObject(result) && typeof result.refused === "string") {
        return rpcError(id, RPC_ERRORS.invalidParams, result.refused);
      }
      return { jsonrpc: "2.0", id, result };
    }
    default:
      return rpcError(id, RPC_ERRORS.methodNotFound, `Method not found: ${method}`);
  }
}
