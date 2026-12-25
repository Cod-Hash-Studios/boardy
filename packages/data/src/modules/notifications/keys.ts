import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["notifications"] as const;

/** Personal, so no organization segment. */
export const notificationsKeys = {
  all,
  list: (filters: Record<string, unknown> = {}) => [...all, "list", filters] as const,
  summary: () => [...all, "summary"] as const,
  preferences: () => [...all, "preferences"] as const,
} satisfies FeatureKeys<"notifications">;
