import { useEffect } from "react";
import { useBoardPreferences } from "@/stores/board-preferences";
import type { BoardControls } from "../canvas/board-controls";

/** Hands the engine how the person looks at boards, kept in this browser, and the theme as it changes. */
export function useBoardLook(engine: BoardControls | null): void {
  // BRD-38: the ground, the others' cursors, the loops, and the view that goes to what agents write (BRD-74).
  const ground = useBoardPreferences((state) => state.ground);
  const cursors = useBoardPreferences((state) => state.cursors);
  const loops = useBoardPreferences((state) => state.loops);
  const agents = useBoardPreferences((state) => state.agents);
  useEffect(() => {
    engine?.setGround(ground);
    engine?.setCursors(cursors);
    engine?.setLoops(loops);
    engine?.setAgents(agents);
  }, [engine, ground, cursors, loops, agents]);
  // BRD-39: the look last chosen in the panel is the one the next object is drawn with.
  const drawing = useBoardPreferences((state) => state.drawing);
  useEffect(() => {
    engine?.setDefaults(drawing);
  }, [engine, drawing]);
  // The theme changed, here, in the menu or in another tab: the board reads the tokens again
  // once the class is on the document, which an effect on the theme itself would run before.
  useEffect(() => {
    if (!engine) return;
    const watcher = new MutationObserver(() => engine.repaint());
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => watcher.disconnect();
  }, [engine]);
}
