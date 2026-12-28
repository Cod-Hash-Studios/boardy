"use client";

import {
  LOCAL_AGENTS_BRIDGE,
  type LocalAgent,
  type LocalAgentId,
  type LocalAgentsBridge,
  type LocalRun,
} from "@app/types/modules/agents/local";
import { useEffect, useState, useSyncExternalStore } from "react";

/** The one a server of ours gives in a browser, where it hosts agents (`HostedAgents`). */
let hosted: LocalAgentsBridge | null = null;
const listeners = new Set<() => void>();

/** Which agents there are, or who is signed in, may have changed: whoever shows them looks again. */
export function agentsChanged(): void {
  for (const listener of listeners) listener();
}

export function offerHosted(bridge: LocalAgentsBridge | null): void {
  hosted = bridge;
  agentsChanged();
}

function onAgentsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What the desktop app gives this page, or a server of ours in a browser; `null` for neither. */
export function bridgeOf(): LocalAgentsBridge | null {
  if (typeof window === "undefined") return null;
  return (Reflect.get(window, LOCAL_AGENTS_BRIDGE) as LocalAgentsBridge | undefined) ?? hosted;
}

/** The same, for a component drawn before it came. */
export const useBridge = (): LocalAgentsBridge | null =>
  useSyncExternalStore(onAgentsChanged, bridgeOf, () => null);

/** Whose agent it is, by which its mark is drawn and its light coloured. */
export type AgentMaker = "claude" | "openai";
export const makerOf = (id: LocalAgentId): AgentMaker =>
  id === "claude-code" || id === "anthropic-key" ? "claude" : "openai";

/** Calls `look` now, as the window is back in front, and as the agents change. */
export function lookAgain(look: () => void): () => void {
  look();
  window.addEventListener("focus", look);
  const leave = onAgentsChanged(look);
  return () => {
    window.removeEventListener("focus", look);
    leave();
  };
}

const NONE: readonly LocalAgent[] = [];

/** The agents that may draw now, looked for again as the window is back in front. */
export function useReadyAgents(): readonly LocalAgent[] {
  return useAgentsFound()?.filter(({ state }) => state === "ready") ?? NONE;
}

/** Every agent, whether it may draw or not; `null` until they were looked at. */
export function useAgentsFound(): readonly LocalAgent[] | null {
  const [agents, setAgents] = useState<readonly LocalAgent[] | null>(null);
  const bridge = useBridge();
  useEffect(() => {
    if (!bridge) return;
    let left = false;
    const stop = lookAgain(
      () =>
        void bridge.agents().then(
          (found) => {
            if (!left) setAgents(found);
          },
          // Not looked at this time: those found before stay.
          () => {},
        ),
    );
    return () => {
      left = true;
      stop();
    };
  }, [bridge]);
  return agents;
}

/** What the person's agent does on a board, whichever page asked it. */
export function useLocalRun(boardId: string): LocalRun | null {
  const [run, setRun] = useState<LocalRun | null>(null);
  const bridge = useBridge();
  useEffect(() => {
    if (!bridge) return;
    let told = false;
    const stop = bridge.onRun((next) => {
      if (next.boardId !== boardId) return;
      told = true;
      setRun(next);
    });
    void bridge.runOf(boardId).then(
      (now) => {
        // What was heard meanwhile is later than this answer.
        if (!told) setRun(now);
      },
      () => {},
    );
    return () => {
      told = true;
      stop();
    };
  }, [bridge, boardId]);
  return run;
}
