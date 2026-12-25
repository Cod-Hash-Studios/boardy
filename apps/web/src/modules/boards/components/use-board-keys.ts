import { useEffect, useEffectEvent } from "react";
import { chordOf, isCommandK, isField, isMac } from "../engine/keys";

/** An open window that keeps the keyboard: the palette opens over none. */
const MODAL = ":is([role=dialog], [role=alertdialog], [role=menu])[data-open]";

/**
 * The keys the editor answers itself, undo and redo, then the palette's (BRD-63), heard before the
 * engine, whose own would undo the board's gestures alone: it listens on the window too, from the
 * moment its module loaded, after this.
 */
export function useBoardKeys({
  onStep,
  onPalette,
  isPaletteOpen,
}: {
  /** None while nothing may be undone here. */
  onStep: ((chord: "undo" | "redo") => void) | null;
  /** None while the palette has no board to search. */
  onPalette: (() => void) | null;
  isPaletteOpen: boolean;
}): void {
  const answer = useEffectEvent((event: KeyboardEvent) => {
    const chord = chordOf(event, isMac());
    let act: (() => void) | null = null;
    if (isCommandK(event, isMac())) {
      // The words selected on the board keep it for their link.
      const isTaken =
        !isPaletteOpen && document.querySelector(`[data-words-bar], ${MODAL}`) !== null;
      if (!isTaken) act = onPalette;
    } else if (onStep && (chord === "undo" || chord === "redo") && !isField(event.target))
      act = () => onStep(chord);
    if (!act) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    act();
  });
  useEffect(() => {
    const heard = (event: KeyboardEvent) => answer(event);
    window.addEventListener("keydown", heard, true);
    return () => window.removeEventListener("keydown", heard, true);
  }, []);
}
