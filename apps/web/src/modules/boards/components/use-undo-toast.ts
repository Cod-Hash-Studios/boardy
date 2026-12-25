"use client";

import { useTranslations } from "next-intl";
import { toast } from "@/components/ui/toast";
import type { Label, Said } from "../engine/history";

/** An undo's own toast: one at a time, the newest press's. */
export const UNDO_TOAST = "board-undo";

/** The kinds a sentence agrees with in French: « une zone a été supprimée ». */
const FEMININE: ReadonlySet<Label["kind"]> = new Set([
  "zone",
  "section",
  "note",
  "shape",
  "arrow",
  "image",
]);

/**
 * What an undo left as it was, said in the removal's toast (BRD-23, BRD-28): the object by its
 * name, or its kind when it has none, and whether it changed or is gone; several at once, one
 * sentence with their count. It never says who changed it: the tab may not know (its own reflow, an
 * agent's write).
 */
export function useUndoToast() {
  const t = useTranslations("boards.board");
  return (said: Said) => {
    if (said.kind === "imageGone") {
      toast.info(t("imageGone"), { id: UNDO_TOAST });
      return;
    }
    const [one, ...more] = said.skips;
    if (!one) return;
    if (more.length > 0) {
      toast.info(t("undoSkipped.many", { count: said.skips.length }), { id: UNDO_TOAST });
      return;
    }
    const { name, kind } = one.label;
    const subject = name ? t("undoSubject.named", { name }) : t(`undoSubject.${kind}`);
    const text = one.gone
      ? t("undoSkipped.gone", {
          subject,
          gender: !name && FEMININE.has(kind) ? "feminine" : "other",
        })
      : t("undoSkipped.changed", { subject });
    toast.info(text, { id: UNDO_TOAST });
  };
}
