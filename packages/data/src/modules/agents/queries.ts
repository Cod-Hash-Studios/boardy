import type { ConnectorClientQuery } from "@app/types/modules/agents/inputs";
import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { agentKeys } from "./keys";
import { getConnectorClient, listAgentLinks } from "./service";

export function agentLinksQuery(organizationId: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: agentKeys.list(organizationId),
    queryFn: ({ signal }) => listAgentLinks({ ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function connectorClientQuery(asked: ConnectorClientQuery, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: agentKeys.client(asked.clientId, asked.redirectUri),
    queryFn: ({ signal }) => getConnectorClient(asked, { ...options, signal }),
    staleTime: TTL.PRIVATE,
  });
}
