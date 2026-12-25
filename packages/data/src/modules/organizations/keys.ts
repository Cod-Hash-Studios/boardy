import type { FeatureKeys } from "../../hooks/feature-keys";

const all = ["organizations"] as const;

export const organizationsKeys = {
  all,
  list: () => [...all, "list"] as const,
  /**
   * Scoped because it holds members' addresses. Invalidation alone would not protect it,
   * since an unmounted query's cached value is still served on the next mount.
   */
  active: (organizationId: string) => [...all, { organizationId }, "active"] as const,
  /** From our API rather than Better Auth. */
  settings: (organizationId: string) => [...all, { organizationId }, "settings"] as const,
  invitation: (id: string) => [...all, "invitation", id] as const,
  /** The invitations sent to the person's own address, in every organization. */
  received: () => [...all, "received"] as const,
} satisfies FeatureKeys<"organizations">;
