import { createHash } from "node:crypto";
import { type RunnerCodeAnswer, type RunnerTurn, runnerCodeAnswerSchema } from "@app/agents/runner";
import type { LocalRunAnswer } from "@app/types/modules/agents/local";
import {
  type HostedAgentDTO,
  type HostedRunEvent,
  type HostedSignInDTO,
  hostedAgentSchema,
  hostedRunAnswerSchema,
  hostedRunEventSchema,
  hostedSignInSchema,
} from "@app/types/modules/hosted/dto";
import type { HostedWay } from "@app/types/modules/hosted/enums";
import { MINUTE, SECOND } from "@app/utils/time";
import type { z } from "zod";
import { AppError } from "../../common/errors";
import { fetchWithin } from "../../common/outbound";
import { env } from "../../config/env";

/**
 * The service that runs a person's own agent (`apps/runner`, docs/features/hosted/), on the private
 * network. It is told who they are by a fingerprint alone, and nothing it answers is repeated in an
 * error: a request to it may hold a sign-in's code or a link's secret.
 */

export interface RunnerPlace {
  url: string;
  token: string;
}

let place: RunnerPlace | null = env.runner;

/** Whether this deployment hosts agents at all. */
export const hostsAgents = (): boolean => place !== null;

/** A test seam: a stand-in, or none. */
export function setRunner(next: RunnerPlace | null): void {
  place = next;
}

/** Always the same for one person, and says nothing of them. */
const keyOf = (userId: string) =>
  createHash("sha256").update(`boardy hosted agent\n${userId}`).digest("hex");

const unavailable = () =>
  new AppError("The service that runs the agent did not answer", "SERVICE_UNAVAILABLE");

async function ask(
  method: "GET" | "POST" | "DELETE",
  userId: string,
  path: string,
  {
    body,
    within = 30 * SECOND,
    signal,
  }: { body?: object; within?: number; signal?: AbortSignal } = {},
): Promise<Response> {
  if (!place) throw new AppError("No agent is hosted here", "HOSTED_AGENT_OFF");
  const { url, token } = place;
  return fetchWithin(
    within,
    `${url}/people/${keyOf(userId)}${path}`,
    {
      method,
      redirect: "error",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
      ...(signal ? { signal } : {}),
    },
    // Read by the caller: a run's stream lasts as long as the run.
    (response) => response,
  ).catch(() => {
    throw unavailable();
  });
}

async function answerOf<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  const read = response.ok
    ? schema.safeParse(await response.json().catch(() => null)).data
    : undefined;
  if (read === undefined) throw unavailable();
  return read;
}

export async function hostedStatus(userId: string): Promise<HostedAgentDTO> {
  return answerOf(await ask("GET", userId, ""), hostedAgentSchema);
}

export async function beginSignIn(userId: string, way: HostedWay): Promise<HostedSignInDTO> {
  return answerOf(await ask("POST", userId, "/sign-in", { body: { way } }), hostedSignInSchema);
}

export async function passCode(userId: string, code: string): Promise<RunnerCodeAnswer> {
  const answer = await ask("POST", userId, "/sign-in/code", { body: { code }, within: MINUTE });
  return answerOf(answer, runnerCodeAnswerSchema);
}

/** Their turns stopped, the program signed out, and their folder gone. */
export async function eraseHosted(userId: string): Promise<void> {
  const answer = await ask("DELETE", userId, "", { within: MINUTE });
  if (!answer.ok) throw unavailable();
}

const runPath = (boardId: string) => `/boards/${encodeURIComponent(boardId)}/run`;

/** `null`: too many turns, theirs or everyone's. */
export async function beginTurn(userId: string, turn: RunnerTurn): Promise<LocalRunAnswer | null> {
  const answer = await ask("POST", userId, runPath(turn.boardId), { body: turn });
  return answer.status === 429 ? null : answerOf(answer, hostedRunAnswerSchema);
}

export async function stopTurn(userId: string, boardId: string): Promise<void> {
  const answer = await ask("DELETE", userId, runPath(boardId));
  if (!answer.ok) throw unavailable();
}

/** Their run on a board as it goes, until it ends or `signal` aborts. */
export async function followTurn(
  userId: string,
  boardId: string,
  signal: AbortSignal,
): Promise<AsyncGenerator<HostedRunEvent>> {
  const { ok, body } = await ask("GET", userId, runPath(boardId), { signal });
  if (!ok || !body) throw unavailable();
  const chunks = body.pipeThrough(new TextDecoderStream());
  async function* events() {
    let rest = "";
    try {
      for await (const chunk of chunks) {
        const lines = (rest + chunk).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) if (line) yield hostedRunEventSchema.parse(JSON.parse(line));
      }
    } catch (error) {
      // The reader left, which stops the request.
      if (!signal.aborted) throw error;
    }
  }
  return events();
}
