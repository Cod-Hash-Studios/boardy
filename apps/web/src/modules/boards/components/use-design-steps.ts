"use client";

import { ApiRequestError, isFinal } from "@app/data/api-client";
import {
  useChangeComponent,
  useChangeTokens,
  useImportTokens,
  useUndoDesign,
} from "@app/data/modules/design/hooks";
import { useTranslations } from "next-intl";
import { toast } from "@/components/ui/toast";
import { useOutcome } from "@/hooks/use-outcome";
import type { DesignAsked, KeepDesign } from "@/lib/design-change";
import { SHEET } from "@/lib/tokens";
import type { DesignStep, PageSteps, TakeBack } from "./element-steps";
import type { ElementPick } from "./layer-rows";
import type { Landing } from "./use-element-edits";

/**
 * The changes made to the design from the board's panels, a component's settings and the project's
 * tokens, among those the page's undo takes back (BRD-61): undone by the change's own undo (DSG-03),
 * made again by asking the same of the file put back.
 */
export function useDesignSteps(
  boardId: string,
  {
    steps,
    landing,
    picked,
  }: {
    steps: PageSteps;
    landing: Landing;
    /** The elements picked, and their screen's file. */
    picked: (Pick<ElementPick, "screenId" | "nodes"> & { path: string }) | null;
  },
) {
  const t = useTranslations("boards.board.element");
  const undo = useUndoDesign();
  const component = useChangeComponent(boardId);
  const tokens = useChangeTokens(boardId);
  const imported = useImportTokens(boardId);
  const say = useOutcome("boards.errors");

  const ask = async (asked: DesignAsked, sha256: string) => {
    if (asked.kind === "component")
      return component.mutateAsync({ name: asked.name, input: { ...asked.input, sha256 } });
    if (asked.kind === "tokens") return tokens.mutateAsync({ ...asked.input, sha256 });
    const { id, sha256: left } = await imported.mutateAsync({ ...asked.input, sha256 });
    return { id, sha256: left ?? sha256 };
  };
  /** The change another now names, `null` once undone; none when its file was written since. */
  const turn = async ({ path, from, undo: { id, sha256 }, asked }: DesignStep) => {
    if (id === null) return ask(asked, sha256);
    const { files } = await undo.mutateAsync(id);
    return files.includes(path) ? { id: null, sha256: from } : null;
  };
  const take = async (step: DesignStep, land: ReturnType<Landing>): Promise<DesignStep | null> => {
    const file = step.path.startsWith("parts/") ? "component" : "screen";
    const what = step.path === SHEET ? "tokens" : file;
    const sayChanged = () => toast.info(t("changedSince", { what }));
    let isGone = false;
    const done = await say(turn(step), {
      handled: (error) => {
        isGone = isFinal(error);
        const since =
          error instanceof ApiRequestError &&
          (error.code === "REVISION_CHANGED" || error.code === "CONFLICT");
        if (since) sayChanged();
        return since;
      },
    });
    if (!done) return isGone ? null : step;
    if (!done.value) {
      sayChanged();
      return null;
    }
    const { id, sha256 } = done.value;
    if (step.pick) land({ ...step.pick, sha256 }, step.pick.nodes);
    return { ...step, from: step.undo.sha256, undo: { id, sha256 } };
  };
  /** From the press that asks for it. */
  const takeBack = (): TakeBack<DesignStep> => {
    const land = landing();
    return (step) => take(step, land);
  };
  const keep: KeepDesign = (path, write) => {
    const land = landing();
    const pick = picked?.path === path ? { screenId: picked.screenId, nodes: picked.nodes } : null;
    return steps.write(path, async (record, latest) => {
      const made = await write(latest);
      if (!made) return null;
      const { id, from, sha256, asked } = made;
      if (id === null) return { sha256, undo: null };
      const step: DesignStep = { path, from, undo: { id, sha256 }, asked, pick };
      record(step);
      if (pick) land({ ...pick, sha256 }, pick.nodes);
      return { sha256, undo: () => void steps.undoOnly(step, takeBack()) };
    });
  };
  return { takeBack, keep };
}
