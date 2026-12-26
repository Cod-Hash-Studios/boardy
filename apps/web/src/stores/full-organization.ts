"use client";

import { DAY } from "@app/utils/time";
import { create } from "zustand";
import { persist, unstable_ssrSafe } from "zustand/middleware";
import { errorKeyOf } from "@/lib/error-key";

/**
 * The window of an organization that is full (MEM-15). A write of this tab refused opens it each
 * time. Found full as it is read, which is how a person learns what their agents were refused, it
 * opens once a day on this browser, so an organization at its bound stays one to work in.
 */
interface FullOrganizationState {
  /** What the open window is about: the organization a write went to, `null` for the one shown. */
  about: { organizationId: string | null } | null;
  /** When each organization was last said to be full, in milliseconds. */
  toldAt: Record<string, number>;
  /** Nothing opens by itself until the storage is read, or it would open at each load. */
  ready: boolean;
  refuse: (organizationId?: string) => void;
  notice: (organizationId: string) => void;
  close: () => void;
  reset: () => void;
}

export const useFullOrganization = create<FullOrganizationState>()(
  persist(
    unstable_ssrSafe((set) => ({
      about: null,
      toldAt: {},
      ready: false,
      refuse: (organizationId) => set({ about: { organizationId: organizationId ?? null } }),
      notice: (organizationId) =>
        set(({ about, toldAt }) => {
          const now = Date.now();
          if (now - (toldAt[organizationId] ?? 0) < DAY) return {};
          return {
            about: about ?? { organizationId },
            toldAt: { ...toldAt, [organizationId]: now },
          };
        }),
      close: () => set({ about: null }),
      reset: () => set({ about: null, toldAt: {} }),
    })),
    {
      name: "full-organization",
      partialize: ({ toldAt }) => ({ toldAt }),
      onRehydrateStorage: () => () => useFullOrganization.setState({ ready: true }),
      skipHydration: true,
    },
  ),
);

/** Opens the window on the refusal of a full organization, `organizationId` when it is not the one shown. */
export function sayFull(error: unknown, organizationId?: string): void {
  if (errorKeyOf(error) === "ORGANIZATION_BOUNDS_REACHED")
    useFullOrganization.getState().refuse(organizationId);
}
