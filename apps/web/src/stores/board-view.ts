"use client";

import { create } from "zustand";
import { persist, unstable_ssrSafe } from "zustand/middleware";

/**
 * Where a person looks on each page of a board, and what they hold selected:
 * the board's view, never in the URL.
 * The cameras persist, per page, so a page reopens where it was left; the
 * selection does not outlive the tab. Written when a gesture settles, never
 * per frame. Its lifetime is declared in `./lifetime.ts`.
 */

export interface Camera {
  /** The page's shift, in its own units: the point at the view's top-left is (-x, -y). */
  x: number;
  y: number;
  zoom: number;
}

interface BoardViewState {
  cameras: Readonly<Record<string, Camera>>;
  /** The selected nodes and screens, by id, on the page in front. */
  selection: readonly string[];
  setCamera: (pageId: string, camera: Camera) => void;
  setSelection: (ids: readonly string[]) => void;
  reset: () => void;
}

/** A page's cameras kept at most: the oldest go first. */
const KEPT = 50;

export const useBoardView = create<BoardViewState>()(
  persist(
    unstable_ssrSafe((set) => ({
      cameras: {},
      selection: [],
      setCamera: (pageId, camera) =>
        set((state) => {
          const { [pageId]: _, ...rest } = state.cameras;
          const kept = Object.entries(rest).slice(-(KEPT - 1));
          return { cameras: { ...Object.fromEntries(kept), [pageId]: camera } };
        }),
      setSelection: (ids) =>
        set((state) =>
          state.selection.length === ids.length && state.selection.every((id, i) => id === ids[i])
            ? state
            : { selection: ids },
        ),
      reset: () => set({ cameras: {}, selection: [] }),
    })),
    {
      name: "board-view",
      partialize: (state) => ({ cameras: state.cameras }),
      skipHydration: true,
    },
  ),
);
