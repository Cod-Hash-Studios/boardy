"use client";

import { ApiRequestError } from "@app/data/api-client";
import { useUndoDesign } from "@app/data/modules/design/hooks";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "@/components/ui/toast";
import { useOutcome } from "@/hooks/use-outcome";
import type { KeepDesign } from "@/lib/design-change";

/** A change of the board's files taken back (DSG-03), and what became of it said. */
export function useUndo() {
  const t = useTranslations("design.undo");
  const write = useUndoDesign();
  const say = useOutcome("design.errors");
  return {
    pending: write.isPending,
    undo: async (id: string) => {
      const back = await say(write.mutateAsync(id), {
        handled: (error) => {
          const already = error instanceof ApiRequestError && error.code === "CONFLICT";
          if (already) toast.info(t("already"));
          return already;
        },
      });
      if (back)
        toast.success(t("done", { count: back.value.files.length, kept: back.value.kept.length }));
    },
  };
}

/** Where a change is kept to be taken back: by `keep`, a board's, else by its own « Annuler » alone. */
export function useKept(keep: KeepDesign | undefined) {
  const { undo } = useUndo();
  const [pending, setPending] = useState(false);
  const alone: KeepDesign = async (_path, write) => {
    const made = await write((sha256) => sha256);
    if (!made) return null;
    const { id, sha256 } = made;
    return { sha256, undo: id === null ? null : () => void undo(id) };
  };
  const kept: KeepDesign = async (path, write) => {
    // From the press: its turn in the board's undo may still be to come.
    setPending(true);
    try {
      return await (keep ?? alone)(path, write);
    } finally {
      setPending(false);
    }
  };
  return { kept, pending };
}
