import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["ai"] as const;
const scope = (organizationId: string) => [...all, { organizationId }] as const;

export const aiKeys = {
  all,
  scope,
  acceptance: (organizationId: string) => [...scope(organizationId), "acceptance"] as const,
} satisfies FeatureKeys<"ai">;
