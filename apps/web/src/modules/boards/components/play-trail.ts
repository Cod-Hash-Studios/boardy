import type { ScreenTransition } from "@app/types/modules/screens/channel";
import { useEffect, useEffectEvent, useState } from "react";

/** How a screen takes the place of another, and whether by the way back. */
export interface Move {
  how: ScreenTransition;
  back: boolean;
}
export const AT_ONCE: Move = { how: "none", back: false };

/** How many screens back the way is known. */
const LONGEST = 50;
/** How long after a screen opened those it leads to are loaded: its own files come first. */
const NEAR_MS = 400;
/** The most of them. */
const NEAREST = 4;

/** The way taken from screen to screen, the browser's own way back included: the last one before this. */
export function useTrail(id: string): string | null {
  const [trail, setTrail] = useState<readonly string[]>([id]);
  if (trail.at(-1) !== id)
    setTrail(trail.at(-2) === id ? trail.slice(0, -1) : [...trail, id].slice(-LONGEST));
  return trail.at(-2) ?? null;
}

/**
 * The screens whose pages are held beside the one on show, unseen: the one before it, as it was left,
 * and those its links open, so a press leads there at once. Those of the last screen stay until
 * this one's take their place.
 */
export function useNear(id: string, before: string | null, linked: readonly string[]): string[] {
  const [near, setNear] = useState<readonly string[]>([]);
  const settle = useEffectEvent(() => setNear([...new Set(linked)].slice(0, NEAREST)));
  // biome-ignore lint/correctness/useExhaustiveDependencies: once a screen, whatever its links are read as meanwhile
  useEffect(() => {
    const later = setTimeout(settle, NEAR_MS);
    return () => clearTimeout(later);
  }, [id]);
  return [...new Set(before ? [before, ...near] : near)].filter((one) => one !== id);
}
