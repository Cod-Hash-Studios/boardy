import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["broadcasts"] as const;

export const broadcastsKeys = {
  all,
  list: (filters: Record<string, unknown> = {}) => [...all, "list", filters] as const,
  detail: (id: string) => [...all, "detail", id] as const,
  preview: (id: string, locale: string) => [...all, "preview", id, locale] as const,
  audience: (target: Record<string, unknown>) => [...all, "audience", target] as const,
  segments: () => [...all, "segments"] as const,
} satisfies FeatureKeys<"broadcasts">;
