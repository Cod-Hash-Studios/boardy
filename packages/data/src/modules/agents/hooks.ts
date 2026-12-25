"use client";

import type {
  ConnectorClientQuery,
  CreateAgentLinkInput,
  GrantConnectorInput,
  UpdateAgentLinkInput,
} from "@app/types/modules/agents/inputs";
import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { projectKeys } from "../projects/keys";
import { useOrganizationId } from "../users/hooks";
import { agentKeys } from "./keys";
import { agentLinksQuery, connectorClientQuery } from "./queries";
import { createAgentLink, grantConnector, revokeAgentLink, updateAgentLink } from "./service";

export function useAgentLinks() {
  const organizationId = useOrganizationId();
  return useRead({ ...agentLinksQuery(organizationId ?? ""), enabled: !!organizationId });
}

/** A link made with the capabilities chosen, in one request; its secret in the answer alone. */
export function useCreateAgentLink() {
  return useModuleWrite({
    mutationFn: (input: CreateAgentLinkInput, { key, organization }) =>
      createAgentLink(input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(agentKeys.all, projectKeys.all),
    // Its answer holds the link's secret, shown once.
    secret: true,
  });
}

/** AGT-03: who asks, `null` when the API knows no such client; read once the request is well formed. */
export function useConnectorClient(asked: ConnectorClientQuery, enabled: boolean) {
  return useRead({ ...connectorClientQuery(asked), enabled });
}

/** AGT-03: the person agrees to a connector; the answer holds its one-time code. */
export function useGrantConnector() {
  return useModuleWrite({
    mutationFn: (input: GrantConnectorInput, { key, organization }) =>
      grantConnector(input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(agentKeys.all, projectKeys.all),
    secret: true,
  });
}

export function useUpdateAgentLink() {
  return useModuleWrite({
    mutationFn: (
      { id, input, revision }: { id: string; input: UpdateAgentLinkInput; revision: number },
      { organization },
    ) => updateAgentLink(id, input, { revision, organization }),
    stale: () => staleAfterWrite(agentKeys.all, projectKeys.all),
  });
}

export function useRevokeAgentLink() {
  return useModuleWrite({
    mutationFn: (id: string, { organization }) => revokeAgentLink(id, { organization }),
    stale: () => staleAfterWrite(agentKeys.all, projectKeys.all),
  });
}
