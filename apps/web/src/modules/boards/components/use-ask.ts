"use client";

import type {
  LocalAgentId,
  LocalRun,
  LocalRunFault,
  LocalRunInput,
} from "@app/types/modules/agents/local";
import { useState } from "react";
import { bridgeOf } from "@/lib/local-agents";

/** What the board's agent is asked, from its field or from a remark, and why it did not start. */
export interface Ask {
  readonly fault: LocalRunFault | null;
  readonly isSending: boolean;
  readonly isRunning: boolean;
  /** Whose agent draws next: the one chosen, the last that drew, or the first ready. */
  readonly chosen: LocalAgentId | undefined;
  choose(agent: LocalAgentId): void;
  /** Whether it began. */
  send(what: Pick<LocalRunInput, "words" | "links" | "tools" | "thread">): Promise<boolean>;
  clear(): void;
}

export function useAsk({
  boardId,
  organizationId,
  agents,
  run,
}: {
  boardId: string;
  organizationId: string | null;
  agents: readonly { readonly id: LocalAgentId }[];
  run: LocalRun | null;
}): Ask {
  const [picked, setPicked] = useState<LocalAgentId | null>(null);
  const [fault, setFault] = useState<LocalRunFault | null>(null);
  const [isSending, setSending] = useState(false);
  const chosen = agents.find(({ id }) => id === (picked ?? run?.agent))?.id ?? agents[0]?.id;
  return {
    fault,
    isSending,
    isRunning: run?.running === true,
    chosen,
    choose: setPicked,
    clear: () => setFault(null),
    send: async (what) => {
      const bridge = bridgeOf();
      if (!bridge || !chosen || !organizationId) return false;
      setFault(null);
      setSending(true);
      const answer = await bridge
        .run({ agent: chosen, organizationId, boardId, ...what })
        .catch(() => null);
      setSending(false);
      if (!answer?.ok) setFault(answer?.fault ?? "unknown");
      return answer?.ok === true;
    },
  };
}
