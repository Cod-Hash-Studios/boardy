"use client";

import { Redo2, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { isMac, shortcutOf } from "../engine/keys";
import type { PageSteps } from "./element-steps";

/**
 * « Annuler » and « Rétablir » in the board's bar (BRD-27): greyed while their stack is empty, their
 * shortcut as the platform writes it in their tooltip and `aria-keyshortcuts`. Loaded after the
 * board, as the exports are, so the kit's tooltip stays off its first load.
 */
export function BoardHistory({
  steps,
  onUndo,
  onRedo,
}: {
  steps: PageSteps;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const t = useTranslations("boards.board");
  const canUndo = useSyncExternalStore(
    steps.subscribe,
    () => steps.canUndo,
    () => false,
  );
  const canRedo = useSyncExternalStore(
    steps.subscribe,
    () => steps.canRedo,
    () => false,
  );
  const mac = isMac();
  const buttons = [
    { chord: "undo", Icon: Undo2, can: canUndo, act: onUndo },
    { chord: "redo", Icon: Redo2, can: canRedo, act: onRedo },
  ] as const;
  return (
    <>
      {buttons.map(({ chord, Icon, can, act }) => {
        const shortcut = shortcutOf(chord, mac);
        return (
          // A disabled button takes no pointer: the tooltip is its wrapper's, the name its own.
          <Hint key={chord} label={t(chord)} shortcut={shortcut.label} side="bottom">
            <span className="inline-flex">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t(chord)}
                aria-keyshortcuts={shortcut.aria}
                disabled={!can}
                onClick={() => act()}
              >
                <Icon aria-hidden />
              </Button>
            </span>
          </Hint>
        );
      })}
    </>
  );
}
