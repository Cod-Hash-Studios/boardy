"use client";

import { START_LIMITS } from "@app/types/modules/start/limits";
import { create } from "zustand";
import type { LibraryPicture } from "@/components/references/picture";

/** What goes with the words of the home's field: a picture of ours, an address, an image of the person's. */
export type HomeReference = { readonly id: string } & (
  | { readonly kind: "library"; readonly picture: LibraryPicture }
  | { readonly kind: "link"; readonly url: string }
  | {
      readonly kind: "image";
      readonly file: File;
      readonly src: string;
      readonly width: number;
      readonly height: number;
    }
);

/**
 * What a person is asking for on the home (STA-28), kept while they look through the library and come
 * back with a picture of it. In this tab's memory alone: an image of theirs is a file of their machine.
 */
interface HomeDraftState {
  words: string;
  references: readonly HomeReference[];
  write: (words: string) => void;
  /** Answers `false` when no more fits. What is there already is not put twice. */
  attach: (reference: HomeReference) => boolean;
  detach: (id: string) => void;
  reset: () => void;
}

const isSame = (one: HomeReference, other: HomeReference) =>
  (one.kind === "library" && other.kind === "library" && one.picture.id === other.picture.id) ||
  (one.kind === "link" && other.kind === "link" && one.url === other.url);

export const useHomeDraft = create<HomeDraftState>()((set, get) => ({
  words: "",
  references: [],
  write: (words) => set({ words: words.slice(0, START_LIMITS.words) }),
  attach: (reference) => {
    const { references } = get();
    if (references.some((one) => isSame(one, reference))) return true;
    if (references.length >= START_LIMITS.references) return false;
    set({ references: [...references, reference] });
    return true;
  },
  detach: (id) =>
    set(({ references }) => ({ references: references.filter((one) => one.id !== id) })),
  reset: () => set({ words: "", references: [] }),
}));

/** A picture of the library, whole, with an id of its own on the board to come. */
export const fromLibrary = (picture: LibraryPicture): HomeReference => ({
  kind: "library",
  id: crypto.randomUUID(),
  picture,
});
