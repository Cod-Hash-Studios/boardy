import type { LocalRunAnswer } from "@app/types/modules/agents/local";
import { type HostedAgentDTO, hostedRunEventSchema } from "@app/types/modules/hosted/dto";
import type { HostedWay } from "@app/types/modules/hosted/enums";
import type { HostedRunInput } from "@app/types/modules/hosted/inputs";
import { type ApiRequestOptions, call, callStream, type MadeIn } from "../../api-client";

/**
 * A person's hosted agent. Called by the app's bridge to it (`apps/web/src/lib/hosted-agents.ts`),
 * never as a mutation: TanStack would keep the sign-in's code in its cache.
 */

export async function getHostedAgent(options: ApiRequestOptions = {}): Promise<HostedAgentDTO> {
  return (await call("GET /api/v1/hosted-agent", {}, options)).data;
}

/** The provider's own page, where the person signs in. */
export async function beginHostedSignIn(way: HostedWay): Promise<string> {
  return (await call("POST /api/v1/hosted-agent/sign-in", { body: { way } })).data.address;
}

export async function finishHostedSignIn(code: string): Promise<HostedAgentDTO> {
  return (await call("POST /api/v1/hosted-agent/sign-in/code", { body: { code } })).data;
}

export async function unplugHostedAgent(): Promise<void> {
  await call("DELETE /api/v1/hosted-agent", {});
}

export async function runHostedAgent(input: HostedRunInput): Promise<LocalRunAnswer> {
  return (await call("POST /api/v1/hosted-agent/runs", { body: input })).data;
}

export async function stopHostedAgent(boardId: string): Promise<void> {
  await call("DELETE /api/v1/hosted-agent/runs/{id}", { params: { id: boardId } });
}

/** The person's own run on a board, until it ends or `options.signal` aborts. */
export function streamHostedRun(boardId: string, options: MadeIn) {
  return callStream(
    "POST /api/v1/boards/{id}/hosted-run",
    hostedRunEventSchema,
    { params: { id: boardId } },
    options,
  );
}
