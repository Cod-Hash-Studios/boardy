import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["projects"] as const;
const scope = (organizationId: string) => [...all, { organizationId }] as const;

export const projectKeys = {
  all,
  scope,
  list: (organizationId: string) => [...scope(organizationId), "list"] as const,
  detail: (organizationId: string, id: string) => [...scope(organizationId), "detail", id] as const,
  rules: (organizationId: string, id: string) => [...scope(organizationId), "rules", id] as const,
} satisfies FeatureKeys<"projects">;
