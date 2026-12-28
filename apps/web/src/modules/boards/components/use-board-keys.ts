import { useEffect, useEffectEvent } from "react";
import { chordOf, isCommandK, isField, isMac, isPlay, isShiftI } from "../engine/keys";

/** An open window that keeps the keyboard: the palette opens over none. */
const MODAL = ":is([role=dialog], [role=alertdialog], [role=menu])[data-open]";

/**
 * The keys the editor answers itself, undo and redo, the palette's (BRD-63) and the library's (LIB-15), heard before the
 * engine, whose own would undo the board's gestures alone: it listens on the window too, from the
 * moment its module loaded, after this.
 */
export function useBoardKeys({
  onStep,
  onPalette,
  onLibrary,
  isPaletteOpen,
  onPlay,
}: {
  /** None while nothing may be undone here. */
  onStep: ((chord: "undo" | "redo") => void) | null;
  /** None while the palette has no board to search. */
  onPalette: (() => void) | null;
  /** None for who arranges nothing here. */
  onLibrary: (() => void) | null;
  isPaletteOpen: boolean;
  /** Plays at once, with nothing to choose; none while there is nothing to play. */
  onPlay: (() => void) | null;
}): void {
  const answer = useEffectEvent((event: KeyboardEvent) => {
    const chord = chordOf(event, isMac());
    let act: (() => void) | null = null;
    if (isCommandK(event, isMac())) {
      // The words selected on the board keep it for their link.
      const isTaken =
        !isPaletteOpen && document.querySelector(`[data-words-bar], ${MODAL}`) !== null;
      if (!isTaken) act = onPalette;
    } else if (isShiftI(event)) {
      if (!document.querySelector(MODAL)) act = onLibrary;
    } else if (onStep && (chord === "undo" || chord === "redo") && !isField(event.target))
      act = () => onStep(chord);
    else if (isPlay(event) && !isField(event.target) && !document.querySelector(MODAL))
      act = onPlay;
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
