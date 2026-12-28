import type { LocalRunAnswer } from "@app/types/modules/agents/local";
import type {
  HostedAgentDTO,
  HostedRunEvent,
  HostedSignInDTO,
} from "@app/types/modules/hosted/dto";
import type { HostedWay } from "@app/types/modules/hosted/enums";
import type { HostedRunInput } from "@app/types/modules/hosted/inputs";
import { MINUTE, secondsOf } from "@app/utils/time";
import { AppError, forbidden, notFound, rateLimited } from "../../common/errors";
import { env } from "../../config/env";
import {
  beginSignIn,
  beginTurn,
  eraseHosted,
  followTurn,
  hostedStatus,
  hostsAgents,
  passCode,
  stopTurn,
} from "../../integrations/runner";
import type { AuthUser } from "../../types";
import { hostedLink, withdrawHostedLinks } from "../agents";
import { type Caller, callerOfPerson } from "../auth";
import { requireBoard } from "../boards";
import { handThread } from "../comments";
import { organizationsOfPerson } from "../organizations";
import { consumeThrottle, type ThrottleRule } from "../rate-limit";

/** Each starts a program, or lets a code be tried. */
const LIMITS = {
  signIn: { policy: "hosted-sign-ins", limit: 10, windowSeconds: secondsOf(15 * MINUTE) },
  code: { policy: "hosted-codes", limit: 20, windowSeconds: secondsOf(15 * MINUTE) },
  run: { policy: "hosted-runs", limit: 60, windowSeconds: secondsOf(60 * MINUTE) },
  follow: { policy: "hosted-streams", limit: 120, windowSeconds: secondsOf(MINUTE) },
} as const satisfies Record<string, ThrottleRule>;

async function spend(user: AuthUser, what: keyof typeof LIMITS): Promise<void> {
  const spent = await consumeThrottle(`hosted-${what}:${user.id}`, LIMITS[what]);
  if (!spent.allowed) throw rateLimited("Too many tries: wait a little", spent.throttled);
}

/** Without a runner nothing of it is served. */
function requireHosting(): void {
  if (!hostsAgents()) throw new AppError("No agent is hosted here", "HOSTED_AGENT_OFF");
}

/** An operator acting as a person neither sees their plan nor what it draws. */
function refuseOperator(impersonatedBy: string | null): void {
  if (impersonatedBy) throw forbidden("Not while impersonating");
}

export async function readHostedAgent(person: {
  user: AuthUser;
  impersonatedBy: string | null;
}): Promise<HostedAgentDTO> {
  requireHosting();
  refuseOperator(person.impersonatedBy);
  return hostedStatus(person.user.id);
}

export async function beginHostedSignIn(user: AuthUser, way: HostedWay): Promise<HostedSignInDTO> {
  requireHosting();
  await spend(user, "signIn");
  return beginSignIn(user.id, way);
}

/** Passed on at once, once: no variable of ours outlives this call with it. */
export async function finishHostedSignIn(user: AuthUser, code: string): Promise<HostedAgentDTO> {
  requireHosting();
  await spend(user, "code");
  const answer = await passCode(user.id, code);
  if (answer.accepted) return { state: answer.state, plan: answer.plan };
  throw answer.reason === "incomplete"
    ? new AppError("Part of the code is missing", "HOSTED_CODE_INCOMPLETE")
    : new AppError("The code was not accepted", "HOSTED_CODE_REFUSED");
}

/** Their folder first, which alone holds a sign-in; then the link its agent held in each organization. */
export async function unplugHosted(user: AuthUser): Promise<void> {
  requireHosting();
  await eraseHosted(user.id);
  for (const { id } of await organizationsOfPerson(user.id)) {
    const caller = await callerOfPerson(user, id);
    if (caller) await withdrawHostedLinks(caller);
  }
}

/** Their rights read again at each turn, then at each call its agent makes with the link. */
export async function runHosted(user: AuthUser, input: HostedRunInput): Promise<LocalRunAnswer> {
  requireHosting();
  const caller = await callerOfPerson(user, input.organizationId);
  if (!caller) throw notFound("No such board", "BOARD_NOT_FOUND");
  await requireBoard(caller, input.boardId, "edit");
  await spend(user, "run");
  // Signed out, no link is made for nothing.
  if ((await hostedStatus(user.id)).state === "signed-out")
    return { ok: false, fault: "signed-out" };
  const { id, secret } = await hostedLink(caller);
  // Handed to it as to any agent of theirs, so that it answers in the thread and says it is done.
  if (input.thread) await handThread(caller, input.thread, id);
  const answer = await beginTurn(user.id, {
    ...input,
    connector: `${env.authOrigin}/api/mcp`,
    secret,
  });
  if (!answer) throw new AppError("Too many turns wait already", "SERVICE_UNAVAILABLE");
  return answer;
}

export async function stopHosted(user: AuthUser, boardId: string): Promise<void> {
  requireHosting();
  await stopTurn(user.id, boardId);
}

/** The caller's own run on a board they may change, for as long as they may. */
export async function followHosted(
  caller: Caller,
  boardId: string,
  request: { signal: AbortSignal; standing: () => Promise<unknown> },
): Promise<AsyncIterable<HostedRunEvent>> {
  requireHosting();
  refuseOperator(caller.actor.kind === "person" ? caller.actor.impersonatedBy : null);
  await requireBoard(caller, boardId, "edit");
  await spend(caller.user, "follow");
  const left = new AbortController();
  const events = await followTurn(
    caller.user.id,
    boardId,
    AbortSignal.any([request.signal, left.signal]),
  );
  async function* theirs() {
    try {
      for await (const event of events) {
        if (event.type === "heartbeat" && !(await stands())) return;
        yield event;
      }
    } finally {
      left.abort();
    }
  }
  const stands = async () => {
    if ((await request.standing()) === null) return false;
    return requireBoard(caller, boardId, "edit").then(
      () => true,
      (error) => {
        if (error instanceof AppError) return false;
        throw error;
      },
    );
  };
  return theirs();
}
