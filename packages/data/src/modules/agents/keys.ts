import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["agents"] as const;
const scope = (organizationId: string) => [...all, { organizationId }] as const;

export const agentKeys = {
  all,
  scope,
  /** A connector's client, asked for by the consent page: no organization's. */
  client: (clientId: string, redirectUri: string) =>
    [...all, "client", clientId, redirectUri] as const,
  list: (organizationId: string) => [...scope(organizationId), "list"] as const,
} satisfies FeatureKeys<"agents">;
