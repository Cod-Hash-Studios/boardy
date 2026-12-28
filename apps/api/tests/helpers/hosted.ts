import type { RunnerTurn } from "@app/agents/runner";
import { startPeer } from "@app/testing/peer";
import type { LocalRunAnswer } from "@app/types/modules/agents/local";
import type { HostedRunEvent } from "@app/types/modules/hosted/dto";
import { boardPages, boards, projects } from "../../src/db/schema";
import { setRunner } from "../../src/integrations/runner";
import { db } from "./db";

export const RUNNER_TOKEN = "runner-token-of-the-tests-0123456789abcdef";
const ADDRESS = "https://claude.ai/oauth/authorize?z-1";

/** The runner as its contract says it (`packages/agents/src/runner.ts`), in memory: who is plugged, and what it was sent. */
export function standInRunner() {
  const held = {
    plugged: new Set<string>(),
    asked: [] as { method: string; path: string; body: string }[],
    turns: [] as { person: string; turn: RunnerTurn }[],
    answer: { ok: true } as LocalRunAnswer,
    /** What a board's stream says, for whoever plugged the agent in. */
    events: [{ type: "run", run: null }] as HostedRunEvent[],
    /** What happens before each event but the first is sent. */
    between: async () => {},
    status: 200,
  };
  const peer = startPeer(async (request) => {
    const { pathname: path } = new URL(request.url);
    const { method } = request;
    const body = await request.text();
    held.asked.push({ method, path, body });
    if (request.headers.get("authorization") !== `Bearer ${RUNNER_TOKEN}`)
      return new Response(null, { status: 401 });
    if (held.status !== 200) return new Response(`broken by ${body}`, { status: held.status });
    const [, , person = "", part, board, end] = path.split("/");
    if (!/^[0-9a-f]{64}$/.test(person)) return undefined;
    const plan = held.plugged.has(person) ? "max" : null;
    const state = plan ? "ready" : "signed-out";
    if (!part) {
      if (method === "GET") return Response.json({ state, plan });
      held.plugged.delete(person);
      return new Response(null, { status: 204 });
    }
    if (part === "sign-in" && !board) return Response.json({ address: ADDRESS });
    if (part === "sign-in") {
      const { code } = JSON.parse(body) as { code: string };
      if (!code.includes("#")) return Response.json({ accepted: false, reason: "incomplete" });
      if (!code.startsWith("good")) return Response.json({ accepted: false, reason: "refused" });
      held.plugged.add(person);
      return Response.json({ accepted: true, state: "ready", plan: "max" });
    }
    if (part !== "boards" || end !== "run") return undefined;
    if (method === "POST") {
      held.turns.push({ person, turn: JSON.parse(body) });
      return Response.json(held.answer);
    }
    if (method === "DELETE") return new Response(null, { status: 204 });
    return new Response(
      new ReadableStream<Uint8Array>({
        async start(controller) {
          for (const [at, event] of held.events.entries()) {
            if (at > 0) await held.between();
            controller.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`));
          }
          controller.close();
        },
      }),
    );
  });
  setRunner({ url: peer.origin, token: RUNNER_TOKEN });
  return Object.assign(held, {
    stop: async () => {
      setRunner(null);
      await peer.stop();
    },
  });
}

/** A board in an organization, for a turn to draw on. */
export async function aBoardIn(organizationId: string): Promise<string> {
  const [project] = await db
    .insert(projects)
    .values({ organizationId, name: "Bakery", logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  const [board] = await db
    .insert(boards)
    .values({ organizationId, projectId: project?.id ?? "", name: "Bakery" })
    .returning({ id: boards.id });
  const boardId = board?.id ?? "";
  await db.insert(boardPages).values({ organizationId, boardId, name: "Page 1", position: 0 });
  return boardId;
}

export const aTurn = (organizationId: string, boardId: string, words = "Draw a page") => ({
  organizationId,
  boardId,
  words,
  links: [],
});
