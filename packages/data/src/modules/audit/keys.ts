import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["audit"] as const;
const scope = (organizationId: string) => [...all, { organizationId }] as const;

export const auditKeys = {
  all,
  scope,
  list: (organizationId: string, filters: Record<string, unknown> = {}) =>
    [...scope(organizationId), "list", filters] as const,
} satisfies FeatureKeys<"audit">;
