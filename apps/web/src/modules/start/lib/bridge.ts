import type { LocalAgent, LocalAgentId } from "@app/types/modules/agents/local";

/** The programs that sign in by a command of their own, a key having none. */
export type ProgramId = Extract<LocalAgentId, "claude-code" | "codex">;
export const isProgram = (id: LocalAgentId): id is ProgramId =>
  id === "claude-code" || id === "codex";

/** What signs each in, typed in a terminal. */
export const SIGN_IN: Readonly<Record<ProgramId, string>> = {
  "claude-code": "claude auth login",
  codex: "codex login",
};

/** Where each is had from. */
export const GET_IT: Readonly<Record<ProgramId, string>> = {
  "claude-code": "https://code.claude.com/docs/en/setup",
  codex: "https://developers.openai.com/codex/cli",
};

/** The agents to list: what is there, ready or signed out, those ready first (STA-17, STA-18). */
export function shownAgents(agents: readonly LocalAgent[]): LocalAgent[] {
  const there = agents.filter(({ state }) => state !== "missing");
  return [
    ...there.filter(({ state }) => state === "ready"),
    ...there.filter(({ id, state }) => state !== "ready" && isProgram(id)),
  ];
}
