import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["users"] as const;
const lists = () => [...all, "list"] as const;

export const usersKeys = {
  all,
  profile: () => [...all, "profile"] as const,
  lists,
  list: (filters: Record<string, unknown> = {}) => [...lists(), filters] as const,
} satisfies FeatureKeys<"users">;
