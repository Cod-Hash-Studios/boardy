"use client";

import { create } from "zustand";
import { persist, unstable_ssrSafe } from "zustand/middleware";

/**
 * The account ids on this browser that acknowledged the AI disclosure (AI Act, article 50).
 * Kept in the browser, not on the profile: showing it again on a new browser still meets the duty.
 * A product that must prove who read it stores the acknowledgement on the person's row instead.
 */
interface AiDisclosureState {
  acknowledged: string[];
  acknowledge: (userId: string) => void;
  reset: () => void;
}

export const useAiDisclosure = create<AiDisclosureState>()(
  persist(
    unstable_ssrSafe((set) => ({
      acknowledged: [],
      acknowledge: (userId) =>
        set((state) => ({
          acknowledged: state.acknowledged.includes(userId)
            ? state.acknowledged
            : [...state.acknowledged, userId],
        })),
      reset: () => set({ acknowledged: [] }),
    })),
    {
      name: "ai-disclosure",
      partialize: (state) => ({ acknowledged: state.acknowledged }),
      skipHydration: true,
    },
  ),
);
