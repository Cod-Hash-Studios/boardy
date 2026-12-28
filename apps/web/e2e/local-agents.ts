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
export async function withLocalAgents(page: Page, { hosted = false } = {}) {
  const runs: LocalRunInput[] = [];
  await page.exposeFunction("__asked", (input: LocalRunInput) => void runs.push(input));
  await page.addInitScript(
    ({ name, hosted }) => {
      const played = window as unknown as {
        __asked: (input: unknown) => Promise<void>;
        __tell: (run: LocalRun) => void;
      };
      const listeners = new Set<(run: LocalRun) => void>();
      let isIn = false;
      played.__tell = (run) => {
        for (const listener of listeners) listener(run);
      };
      const bridge: LocalAgentsBridge = {
        // Hosted (HST-01), it is one agent, out until its code is given.
        ...(hosted
          ? {
              remarks: true,
              hosted: {
                begin: async () => "https://claude.ai/oauth/authorize?z-1",
                code: async () => {
                  isIn = true;
                  window.dispatchEvent(new Event("focus"));
                },
                out: async () => {},
              },
            }
          : {}),
        agents: async () =>
          hosted
            ? [
                {
                  id: "claude-code",
                  state: isIn ? "ready" : "signed-out",
                  plan: isIn ? "max" : null,
                },
              ]
            : [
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
    },
    { name: LOCAL_AGENTS_BRIDGE, hosted },
  );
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
          moments: [{ kind: "asked", words: runs.at(-1)?.words ?? "" }, ...moments],
        },
      ),
  };
}
