"use client";

import { ApiRequestError, isFinal } from "@app/data/api-client";
import { useEditScreen, useTakeBackEdit } from "@app/data/modules/screens/hooks";
import type { ScreenEdit } from "@app/types/modules/screens/inputs";
import { useTranslations } from "next-intl";
import { toast } from "@/components/ui/toast";
import { useOutcome } from "@/hooks/use-outcome";
import type { ElementStep, PageSteps, TakeBack } from "./element-steps";
import type { ElementPick } from "./layer-rows";
import type { useElementPick } from "./use-element-pick";

/** One sentence at a time: the newest change's, whose « Annuler » takes it back. */
const ELEMENT_TOAST = "board-element";

export type Landing = ReturnType<typeof useElementPick>["landing"];

/** The step taken back or made again, from the press that asks for it; said when its file changed since. */
function useTakeBack(boardId: string, landing: Landing): () => TakeBack<ElementStep> {
  const t = useTranslations("boards.board.element");
  const write = useTakeBackEdit();
  const say = useOutcome("boards.errors");
  const take = async (step: ElementStep, land: ReturnType<Landing>) => {
    let isGone = false;
    const done = await say(write.mutateAsync({ boardId, path: step.path, input: step.undo }), {
      handled: (error) => {
        isGone = isFinal(error);
        const since = error instanceof ApiRequestError && error.code === "REVISION_CHANGED";
        if (since) toast.info(t("changedSince", { what: "screen" }), { id: ELEMENT_TOAST });
        return since;
      },
    });
    if (!done) return isGone ? null : step;
    const { sha256, undo } = done.value;
    land({ screenId: step.screenId, sha256, nodes: step.before }, step.after);
    return { ...step, from: step.undo.sha256, undo, before: step.after, after: step.before };
  };
  return () => {
    const land = landing();
    return (step) => take(step, land);
  };
}

/**
 * The changes a person makes to a screen's elements, in the page or from the board's panels (BRD-50,
 * BRD-56 to BRD-58), one after the other: each is read against the version its places were, and what
 * this tab wrote since without moving any place. A file someone else wrote refuses it; each can be
 * taken back.
 */
export function useElementEdits(
  boardId: string,
  { steps, landing }: { steps: PageSteps; landing: Landing },
) {
  const t = useTranslations("boards.board.layers");
  const write = useEditScreen();
  const say = useOutcome("boards.errors");
  const takeBack = useTakeBack(boardId, landing);

  const change = async (
    /** What it changes; no node, a change made in the page, which picks for itself. */
    pick: ElementPick,
    path: string,
    edits: ScreenEdit[],
    /** `after`: what is picked once it is written, when its places are no longer the ones picked. */
    { said, after = pick.nodes }: { said?: string; after?: ElementPick["nodes"] },
    land: ReturnType<Landing>,
    record: (step: ElementStep) => void,
    latest: (sha256: string) => string,
  ): Promise<string | null> => {
    const { screenId, nodes: before } = pick;
    const sha256 = latest(pick.sha256);
    const done = await say(write.mutateAsync({ boardId, path, input: { sha256, edits } }), {
      handled: (error) => {
        const locked = error instanceof ApiRequestError && error.code === "CONFLICT";
        if (locked) toast.info(t("isLocked"), { id: ELEMENT_TOAST });
        return locked;
      },
    });
    if (!done) return null;
    const { sha256: written, undo } = done.value;
    if (written === sha256) return written;
    const step: ElementStep = { screenId, path, from: sha256, undo, before, after };
    record(step);
    if (before.length > 0) land({ screenId, sha256: written, nodes: after }, before);
    if (said)
      toast.info(said, {
        id: ELEMENT_TOAST,
        action: { label: t("undo"), onClick: () => void steps.undoOnly(step, takeBack()) },
      });
    return written;
  };

  return {
    boardId,
    pending: write.isPending,
    /** What ⌘Z and ⇧⌘Z hand the page's undo for one of them. */
    takeBack,
    /** Resolves to the version written, `null` when it was refused. */
    send: (
      pick: ElementPick,
      path: string,
      edits: ScreenEdit[],
      how: Parameters<typeof change>[3] = {},
    ) => {
      const land = landing();
      return steps.write(path, (...door) => change(pick, path, edits, how, land, ...door));
    },
  };
}

export type ElementEdits = ReturnType<typeof useElementEdits>;
