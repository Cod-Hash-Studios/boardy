"use client";

import type { DrawnWarning } from "@app/types/modules/boards/enums";
import { TriangleAlert } from "lucide-react";
import { loadable } from "@/lib/loadable";
import { useWarningSentence } from "./use-warning-sentence";

/** The kit's tooltip and its positioning, 36 kB: loaded with the first cut screen alone. */
const ScreenWarningTip = loadable(
  () => import("./screen-warning-tip").then((m) => m.default),
  Triangle,
);

/** The same triangle, its sentence its name, until the tooltip has loaded or when it cannot. */
function Triangle({ sentence }: { sentence: string }) {
  return (
    <span
      role="img"
      aria-label={sentence}
      className="inline-grid size-6 shrink-0 place-items-center text-warning-text"
    >
      <TriangleAlert aria-hidden className="size-3.5" />
    </span>
  );
}

/**
 * A small mark beside a screen's name, its sentence its name and its tooltip, the keyboard's as the
 * pointer's. Until the tooltip has loaded, the same triangle stands in its place.
 */
export const WarningMark = ({ sentence }: { sentence: string }) => (
  <ScreenWarningTip sentence={sentence} />
);

/** What a screen's drawing found wrong in it. The board's own mark is `engine/warning-mark.ts`. */
export function ScreenWarningMark({ warnings }: { warnings: readonly DrawnWarning[] }) {
  const sentenceOf = useWarningSentence();
  return warnings.length > 0 ? <WarningMark sentence={sentenceOf(warnings)} /> : null;
}
