"use client";

import {
  LOCAL_AGENTS_BRIDGE,
  type LocalAgent,
  type LocalAgentId,
  type LocalAgentsBridge,
  type LocalRun,
} from "@app/types/modules/agents/local";
import { useEffect, useState } from "react";

/** What the desktop app gives this page; `null` in a browser, and in an app made before it. */
export function bridgeOf(): LocalAgentsBridge | null {
  if (typeof window === "undefined") return null;
  return (Reflect.get(window, LOCAL_AGENTS_BRIDGE) as LocalAgentsBridge | undefined) ?? null;
}

/** Whose agent it is, by which its mark is drawn and its light coloured. */
export type AgentMaker = "claude" | "openai";
export const makerOf = (id: LocalAgentId): AgentMaker =>
  id === "claude-code" || id === "anthropic-key" ? "claude" : "openai";

/** The agents of this machine that may draw now, looked for again as the window is back in front. */
export function useReadyAgents(): readonly LocalAgent[] {
  const [agents, setAgents] = useState<readonly LocalAgent[]>([]);
  useEffect(() => {
    const bridge = bridgeOf();
    if (!bridge) return;
    let left = false;
    const look = () =>
      void bridge.agents().then(
        (found) => {
          if (!left) setAgents(found.filter(({ state }) => state === "ready"));
        },
        // Not looked at this time: those found before stay.
        () => {},
      );
    look();
    window.addEventListener("focus", look);
    return () => {
      left = true;
      window.removeEventListener("focus", look);
    };
  }, []);
  return agents;
}

/** What the agent of this machine does on a board, whichever page asked it. */
export function useLocalRun(boardId: string): LocalRun | null {
  const [run, setRun] = useState<LocalRun | null>(null);
  useEffect(() => {
    const bridge = bridgeOf();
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
  }, [boardId]);
  return run;
}
