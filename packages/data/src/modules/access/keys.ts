import type { TargetKind } from "@app/types/modules/access/enums";
import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["access"] as const;

export const accessKeys = {
  all,
  landing: () => [...all, "landing"] as const,
  onboarding: () => [...all, "onboarding"] as const,
  /** An invitation of the person's own that ran out, read once its link was refused. */
  lapsed: (id: string) => [...all, "lapsed", id] as const,
  /** A target's shares, in the organization that holds it. */
  shares: (organizationId: string) => [...all, "shares", { organizationId }] as const,
  /** One project's or one board's shares. */
  sharesOf: (organizationId: string, kind: TargetKind, id: string) =>
    [...all, "shares", { organizationId }, kind, id] as const,
} satisfies FeatureKeys<"access">;
