"use client";

import { useEffect } from "react";
import { STORES } from "@/stores/lifetime";

/**
 * Rehydrates every persisted store after mount, since `skipHydration` keeps the server render
 * off `localStorage`. It rehydrates again when another tab writes, so this tab never writes back stale state.
 */
export function StoreHydration() {
  useEffect(() => {
    // Optional: zustand 5 omits `persist` when `localStorage` was unreadable at creation.
    for (const { store } of STORES) void store.persist?.rehydrate();
    const follow = (event: StorageEvent) => {
      for (const { store } of STORES) {
        // A null key is another tab's `localStorage.clear()`.
        if (event.key === null || event.key === store.persist?.getOptions().name)
          void store.persist?.rehydrate();
      }
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, []);
  return null;
}
