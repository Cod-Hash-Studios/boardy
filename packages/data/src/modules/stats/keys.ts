import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["stats"] as const;

export const statsKeys = {
  all,
  numbers: (window: { from: string; to: string } | null) =>
    [...all, "numbers", window ?? "default"] as const,
} satisfies FeatureKeys<"stats">;
