import { START_LIMITS } from "@app/types/modules/start/limits";

/**
 * What a visitor wrote in the landing's field before signing in (STA-24), kept in this browser by
 * `apps/landing/src/components/wish.ts`, under this name and in this shape.
 */
const KEPT = "boardy.wish";

export interface Wish {
  words: string;
  /** They asked for it to be made: the start goes on by itself. Only written, it waits in the field. */
  sent: boolean;
}

export function readWish(): Wish | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT) ?? "null");
    if (!kept || typeof kept !== "object" || !("words" in kept)) return null;
    if (typeof kept.words !== "string") return null;
    const words = kept.words.slice(0, START_LIMITS.words);
    if (words.trim().length < START_LIMITS.wordsMin) return null;
    return { words, sent: "sent" in kept && kept.sent === true };
  } catch {
    // Storage refused, or not ours: nothing was said.
    return null;
  }
}

/** On the server from now on, for any browser and the desktop app. */
export function dropWish(): void {
  try {
    localStorage.removeItem(KEPT);
  } catch {
    // Storage refused: there was nothing to drop.
  }
}
