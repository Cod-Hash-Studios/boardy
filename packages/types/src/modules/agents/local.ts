import { z } from "zod";
import type { HostedWay } from "../hosted/enums";

/**
 * The agents the desktop app runs on the person's own machine, and what it answers a page about
 * them (`docs/desktop.md`, "Agents of the machine"). The product sells no model: each draws with
 * the plan or the key the person already pays for, which never leaves the machine.
 */

/** The bridge's name on `window`, in the desktop app alone. */
export const LOCAL_AGENTS_BRIDGE = "boardyDesktop";

/** A program the person installed and signed in, or their own key kept by the app. */
export const LOCAL_AGENT_IDS = ["claude-code", "codex", "anthropic-key", "openai-key"] as const;
export type LocalAgentId = (typeof LOCAL_AGENT_IDS)[number];

/** The two that are a key rather than a program: added, then forgotten, from a page. */
export const LOCAL_KEY_IDS = [
  "anthropic-key",
  "openai-key",
] as const satisfies readonly LocalAgentId[];
export type LocalKeyId = (typeof LOCAL_KEY_IDS)[number];

export const LOCAL_AGENT_STATES = ["ready", "signed-out", "missing"] as const;
export type LocalAgentState = (typeof LOCAL_AGENT_STATES)[number];

export interface LocalAgent {
  readonly id: LocalAgentId;
  readonly state: LocalAgentState;
  /** The plan as its own program names it, "max" or "ChatGPT"; `null` when it says none. */
  readonly plan: string | null;
}

export const LOCAL_RUN_LIMITS = {
  words: 8000,
  key: 400,
  links: 8,
  tools: 8,
  thought: 2000,
} as const;

/** What an agent asks before it draws: past them, it is an interview. */
export const LOCAL_BRIEF_LIMITS = { questions: 3, answers: 4, understood: 600, said: 200 } as const;

/** The name of a tool the person gave their program, an MCP server, as both programs take it. */
export const LOCAL_TOOL_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** One of them, as a page may know it: neither its address, its command, nor what it is opened with. */
export interface LocalTool {
  readonly name: string;
  /** `signed-out`: the program has to be signed in to it first. */
  readonly state: "ready" | "signed-out";
}

/** What a page asks: words for one agent, on one board of the organization its address names. */
export const localRunSchema = z.strictObject({
  agent: z.enum(LOCAL_AGENT_IDS),
  organizationId: z.string().min(1).max(64),
  boardId: z.uuid(),
  words: z.string().trim().min(1).max(LOCAL_RUN_LIMITS.words),
  /** The pages the person pasted: the only addresses the agent may read. */
  links: z.array(z.url({ protocol: /^https$/ })).max(LOCAL_RUN_LIMITS.links),
  /** The tools of theirs turned on for this run, by their names; an app older than them refuses the field. */
  tools: z.array(z.string().regex(LOCAL_TOOL_NAME)).max(LOCAL_RUN_LIMITS.tools).optional(),
  /** It draws nothing yet: it reads, then asks what it misses. (`LocalAgentsBridge.brief`). */
  brief: z.boolean().optional(),
  /** The remark it is asked to deal with (CMT-04): handed to it, so that it answers there (`LocalAgentsBridge.remarks`). */
  thread: z.uuid().optional(),
});
export type LocalRunInput = z.infer<typeof localRunSchema>;

export const localKeySchema = z.strictObject({
  id: z.enum(LOCAL_KEY_IDS),
  /** `null` forgets it. */
  key: z.string().trim().min(8).max(LOCAL_RUN_LIMITS.key).nullable(),
});
export type LocalKeyInput = z.infer<typeof localKeySchema>;

/** Why a run did not start, or ended before its work. */
export const LOCAL_RUN_FAULTS = [
  /** The person did not agree to it in the app's own window. */
  "refused",
  /** One already draws on this board. */
  "busy",
  "missing",
  "signed-out",
  /** The plan's or the key's own limit. */
  "limit",
  "offline",
  "unknown",
] as const;
export type LocalRunFault = (typeof LOCAL_RUN_FAULTS)[number];

const short = (most: number) =>
  z
    .string()
    .trim()
    .min(1)
    .transform((text) => text.slice(0, most));

/**
 * What an agent answers before it draws (STA-27): what it understood, then what it misses, each with
 * answers to press. Its own words, read as data: one too long is cut, one too many is left out.
 */
export const localBriefSchema = z.object({
  understood: short(LOCAL_BRIEF_LIMITS.understood),
  questions: z
    .array(
      z.object({
        ask: short(LOCAL_BRIEF_LIMITS.said),
        answers: z
          .array(short(LOCAL_BRIEF_LIMITS.said))
          .transform((all) => [...new Set(all)].slice(0, LOCAL_BRIEF_LIMITS.answers))
          .default([]),
      }),
    )
    .transform((all) => all.slice(0, LOCAL_BRIEF_LIMITS.questions))
    .default([]),
});
export type LocalBrief = z.infer<typeof localBriefSchema>;

/** The brief an agent wrote, whatever it wrote around it; `null` for words that hold none. */
export function readBrief(text: string): LocalBrief | null {
  const [from, to] = [text.indexOf("{"), text.lastIndexOf("}")];
  if (from < 0 || to < from) return null;
  try {
    return localBriefSchema.safeParse(JSON.parse(text.slice(from, to + 1))).data ?? null;
  } catch {
    return null;
  }
}

/** One moment of a run, in the order it happened. */
export type LocalRunMoment =
  | { readonly kind: "asked"; readonly words: string }
  /** A tool of the board's, by its name in the connector, and the screens it names. */
  | { readonly kind: "did"; readonly tool: string; readonly screens: readonly string[] }
  /** A tool of the person's own, by its name. */
  | { readonly kind: "used"; readonly tool: string }
  /** `thought`: said to itself before it did something, as its program sums it up. A mark, not a kind
   *  of its own: a page of an older version reads the moments it knows, and would stop at another. */
  | { readonly kind: "said"; readonly text: string; readonly thought?: true }
  /** It draws nothing yet: what it understood, and what it asks. */
  | ({ readonly kind: "wondered" } & LocalBrief)
  | { readonly kind: "ended"; readonly fault: LocalRunFault | "stopped" | null };

/** The conversation held with one agent on one board, found again after a quit. */
export interface LocalRun {
  readonly boardId: string;
  readonly agent: LocalAgentId;
  readonly running: boolean;
  /** Asked, and not begun: others draw first on the machine it shares. */
  readonly waiting?: true;
  readonly startedAt: string;
  readonly moments: readonly LocalRunMoment[];
}

export type LocalRunAnswer =
  { readonly ok: true } | { readonly ok: false; readonly fault: LocalRunFault };

/** How a person signs a hosted agent in, on its provider's page, and out (docs/features/hosted/). */
export interface HostedPlug {
  /** The provider's address, whose page gives a code. */
  begin(way: HostedWay): Promise<string>;
  code(code: string): Promise<void>;
  out(): Promise<void>;
}

/** What the app gives a page of the product, and nothing else of the machine. */
export interface LocalAgentsBridge {
  /** Its agent runs on a machine of ours, not the person's, who plugs it in from a page. */
  readonly hosted?: HostedPlug;
  agents(): Promise<readonly LocalAgent[]>;
  keepKey(input: LocalKeyInput): Promise<boolean>;
  /** The tools the person gave this program; absent in an app made before them. */
  tools?(agent: LocalAgentId): Promise<readonly LocalTool[]>;
  /** A run takes a remark, its `thread`; absent in an app made before, which refuses the field. */
  readonly remarks?: true;
  /** The same run, a brief: it asks, and draws nothing; absent in an app made before them. */
  brief?(input: Omit<LocalRunInput, "brief">): Promise<LocalRunAnswer>;
  /** Starts, or goes on with the board's conversation when it is with the same agent. */
  run(input: LocalRunInput): Promise<LocalRunAnswer>;
  stop(boardId: string): Promise<void>;
  runOf(boardId: string): Promise<LocalRun | null>;
  /** Called with the whole run each time it changes; answers what ends the listening. */
  onRun(listener: (run: LocalRun) => void): () => void;
}
