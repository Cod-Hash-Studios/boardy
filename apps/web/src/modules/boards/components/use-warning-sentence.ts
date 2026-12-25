"use client";

import { DRAWN_WARNINGS, type DrawnWarning } from "@app/types/modules/boards/enums";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { useTranslations } from "next-intl";

const isWarning = (kind: DrawnWarning) => (DRAWN_WARNINGS as readonly string[]).includes(kind);

/**
 * What the mark beside a screen's name says, on the board and on the phone's list alike. What does
 * not hold in it (BRD-66) is said in a few words each, then what to do once: the agent reads which
 * texts and which buttons in the board's outline. One this release does not know, named by an API
 * deployed since, says what to do alone.
 */
export function useWarningSentence(): (warnings: readonly DrawnWarning[]) => string {
  const t = useTranslations("boards.board.drawnWarning");
  return (warnings) =>
    [
      ...warnings
        .filter((kind) => t.has(kind))
        .map((kind) => t(kind, { max: String(SCREEN_LIMITS.maxSize) })),
      ...(warnings.every(isWarning) ? [] : [t("fix")]),
    ].join(" ");
}
