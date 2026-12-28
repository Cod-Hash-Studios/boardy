import {
  LOCAL_AGENTS_BRIDGE,
  type LocalAgentsBridge,
  type LocalRun,
  type LocalRunInput,
} from "@app/types/modules/agents/local";
import type { Page } from "@playwright/test";

/**
 * The desktop app, played by its bridge alone, as its contract says it (`packages/types`,
 * `agents/local.ts`): what the page asks is kept, and what the agent does is told by the test.
 */
export async function withLocalAgents(page: Page) {
  const runs: LocalRunInput[] = [];
  await page.exposeFunction("__asked", (input: LocalRunInput) => void runs.push(input));
  await page.addInitScript((name) => {
    const played = window as unknown as {
      __asked: (input: unknown) => Promise<void>;
      __tell: (run: LocalRun) => void;
    };
    const listeners = new Set<(run: LocalRun) => void>();
    played.__tell = (run) => {
      for (const listener of listeners) listener(run);
    };
    const bridge: LocalAgentsBridge = {
      agents: async () => [
        { id: "claude-code", state: "ready", plan: "max" },
        { id: "codex", state: "ready", plan: "ChatGPT" },
      ],
      keepKey: async () => true,
      run: async (input) => {
        await played.__asked(input);
        return { ok: true };
      },
      stop: async () => {},
      tools: async () => [
        { name: "github", state: "ready" },
        { name: "higgsfield", state: "ready" },
        { name: "studio-media", state: "ready" },
        { name: "figma", state: "signed-out" },
      ],
      runOf: async () => null,
      onRun: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    Reflect.set(window, name, bridge);
  }, LOCAL_AGENTS_BRIDGE);
  return {
    runs,
    tell: (boardId: string, moments: LocalRun["moments"], running = true) =>
      page.evaluate(
        (run) => (window as unknown as { __tell: (run: unknown) => void }).__tell(run),
        {
          boardId,
          agent: "claude-code",
          running,
          startedAt: "2026-12-28T00:00:00.000Z",
          moments: [{ kind: "asked", words: "" }, ...moments],
        },
      ),
  };
}
