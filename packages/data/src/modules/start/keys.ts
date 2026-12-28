import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["start"] as const;

export const startKeys = {
  all,
  current: () => [...all, "current"] as const,
  /** The pictures a start's board holds in its "References" section, by their reference's id. */
  placed: (boardId: string) => [...all, "placed", boardId] as const,
} satisfies FeatureKeys<"start">;
