"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";
import { toast } from "@/components/ui/toast";
import type { BoardControls } from "../canvas/board-controls";

/** One removal toast at a time: the newest removal's. */
export const REMOVAL_TOAST = "board-image-removed";

/**
 * The removal's toast (BRD-28): « Image supprimée » with an « Annuler » that
 * undoes that removal's entry of the page's history, even after other gestures, judged object by
 * object as ⌘Z would. It ends when the history says the entry can no longer be undone by it; a skip
 * is said by the history alone, so one skip makes one sentence.
 */
export function useRemovalToast(engine: Pick<BoardControls, "undo"> | null) {
  const t = useTranslations("boards.board");
  // The entry whose toast is up: an older removal's end leaves the newest's in place.
  const shown = useRef<string | null>(null);
  return {
    removed: (count: number, entryId: string) => {
      shown.current = entryId;
      toast.info(t("imagesRemoved", { count }), {
        id: REMOVAL_TOAST,
        action: { label: t("undoRemoval"), onClick: () => void engine?.undo(entryId) },
      });
    },
    ended: (entryId: string) => {
      if (shown.current !== entryId) return;
      shown.current = null;
      toast.dismiss(REMOVAL_TOAST);
    },
  };
}
