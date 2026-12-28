import { sleep } from "@app/data/hooks/sleep";
import {
  beginHostedSignIn,
  finishHostedSignIn,
  getHostedAgent,
  runHostedAgent,
  stopHostedAgent,
  streamHostedRun,
  unplugHostedAgent,
} from "@app/data/modules/hosted/service";
import type { LocalAgentsBridge, LocalRun, LocalRunInput } from "@app/types/modules/agents/local";
import type { HostedAgentDTO } from "@app/types/modules/hosted/dto";
import { SECOND } from "@app/utils/time";
import { agentsChanged } from "./local-agents";

/** Several parts of a page look at once: they share one answer. */
const KEPT_FOR = 5 * SECOND;
const FIRST_WAIT = SECOND;
const LONGEST_WAIT = 30 * SECOND;

interface Watch {
  readonly left: AbortController;
  /** The run as the stream first says it. */
  readonly first: Promise<LocalRun | null>;
}

/**
 * The desktop app's contract, answered by our API: the person's own agent, on a machine of ours
 * (docs/features/hosted/). The pages that ask an agent know no other difference.
 */
export function hostedBridge(organizationShown: () => string | null): LocalAgentsBridge {
  const listeners = new Set<(run: LocalRun) => void>();
  const watches = new Map<string, Watch>();
  let last: { at: number; agent: Promise<HostedAgentDTO> } | null = null;

  const agent = () => {
    if (!last || Date.now() - last.at > KEPT_FOR)
      last = { at: Date.now(), agent: getHostedAgent() };
    return last.agent;
  };
  const changed = () => {
    last = null;
    agentsChanged();
  };
  const tell = (run: LocalRun) => {
    for (const listener of listeners) listener(run);
    const ended = run.moments.at(-1);
    if (ended?.kind === "ended" && ended.fault === "signed-out") changed();
  };

  /** A board's run, followed until it ends; a stream cut before that is opened again. */
  async function follow(
    boardId: string,
    organization: string | null,
    { signal }: AbortController,
    heard: (run: LocalRun | null) => void,
  ): Promise<void> {
    let run = null as LocalRun | null;
    for (let wait = FIRST_WAIT; !signal.aborted; wait = Math.min(2 * wait, LONGEST_WAIT)) {
      try {
        for await (const event of streamHostedRun(boardId, { organization, signal })) {
          if (event.type !== "run") continue;
          wait = FIRST_WAIT;
          // It was drawing, and the machine knows nothing of it any more: it was started again.
          if (!event.run && run?.running)
            run = {
              ...run,
              running: false,
              moments: [...run.moments, { kind: "ended", fault: "unknown" }],
            };
          else run = event.run;
          heard(run);
          if (run) tell(run);
        }
        if (!run?.running) return;
      } catch {
        // Nothing was going on here that this page knows of: it asks no more.
        if (!run?.running) return heard(null);
      }
      await sleep(wait, signal);
    }
  }

  function watch(boardId: string, organization: string | null): Promise<LocalRun | null> {
    watches.get(boardId)?.left.abort();
    const left = new AbortController();
    const first = new Promise<LocalRun | null>((resolve) => {
      void follow(boardId, organization, left, resolve).finally(() => {
        resolve(null);
        if (watches.get(boardId)?.left === left) watches.delete(boardId);
      });
    });
    watches.set(boardId, { left, first });
    return first;
  }

  async function run({ agent: _, tools: __, ...input }: LocalRunInput) {
    const answer = await runHostedAgent(input);
    if (answer.ok) void watch(input.boardId, input.organizationId);
    else if (answer.fault === "signed-out") changed();
    return answer;
  }

  return {
    remarks: true,
    hosted: {
      begin: beginHostedSignIn,
      code: async (code) => {
        await finishHostedSignIn(code);
        changed();
      },
      out: async () => {
        await unplugHostedAgent();
        changed();
      },
    },
    agents: async () => [{ id: "claude-code", ...(await agent()) }],
    // A key is kept by a machine of the person's own, never by ours.
    keepKey: async () => false,
    brief: (input) => run({ ...input, brief: true }),
    run,
    stop: stopHostedAgent,
    runOf: async (boardId) => {
      const held = watches.get(boardId);
      if (held) return held.first;
      return (await agent()).state === "ready" ? watch(boardId, organizationShown()) : null;
    },
    onRun: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        // The run goes on without a reader; whoever comes back asks for it.
        if (listeners.size === 0) for (const { left } of watches.values()) left.abort();
      };
    },
  };
}
