import type {
  AgentLinkDTO,
  ConnectorClientDTO,
  ConnectorGrantDTO,
  CreatedAgentLinkDTO,
} from "@app/types/modules/agents/dto";
import type {
  ConnectorClientQuery,
  CreateAgentLinkInput,
  GrantConnectorInput,
  UpdateAgentLinkInput,
} from "@app/types/modules/agents/inputs";
import {
  ApiRequestError,
  type ApiRequestOptions,
  call,
  type MadeIn,
  writeOptions,
} from "../../api-client";

/** The caller's own links; an `owner` or an `admin`, every live one of the organization (AGT-04). */
export async function listAgentLinks(options: MadeIn): Promise<AgentLinkDTO[]> {
  const { data } = await call("GET /api/v1/agent-links", {}, options);
  return data;
}

/** Its secret is answered here once; a replay of the same key answers it `null` (AGT-03). */
export async function createAgentLink(
  input: CreateAgentLinkInput,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<CreatedAgentLinkDTO> {
  const { data } = await call(
    "POST /api/v1/agent-links",
    { body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** AGT-03: the client that asks, checked by the API; `null` for one it did not register so. */
export async function getConnectorClient(
  asked: ConnectorClientQuery,
  options: ApiRequestOptions = {},
): Promise<ConnectorClientDTO | null> {
  try {
    return (await call("GET /api/v1/connector-client", { query: asked }, options)).data;
  } catch (error) {
    if (error instanceof ApiRequestError && error.code === "CONNECTOR_CLIENT_INVALID") return null;
    throw error;
  }
}

/** AGT-03: a connector agreed to; where the browser goes next is answered once, `null` on a replay. */
export async function grantConnector(
  input: GrantConnectorInput,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<ConnectorGrantDTO> {
  const { data } = await call(
    "POST /api/v1/agent-links/grants",
    { body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** Holds at the agent's next call (AGT-05, AGT-10). */
export async function updateAgentLink(
  id: string,
  input: UpdateAgentLinkInput,
  { revision, organization }: { revision: number; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<AgentLinkDTO> {
  const { data } = await call(
    "PATCH /api/v1/agent-links/{id}",
    { params: { id }, body: input },
    writeOptions({ revision, organization }, options),
  );
  return data;
}

/** Withdrawn at once: the agent's next call is refused (AGT-06). */
export async function revokeAgentLink(id: string, options: MadeIn): Promise<void> {
  await call("DELETE /api/v1/agent-links/{id}", { params: { id } }, options);
}
