import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["auth"] as const;

/** The public configuration is the auth module's, with no person and no organization. */
export const authKeys = {
  all,
  config: () => [...all, "config"] as const,
} satisfies FeatureKeys<"auth">;
