import { folded } from "@app/utils/folded";
import type { PaletteEntry } from "./contract";

/** The entries whose words hold each word typed, in the order they were given. */
export function found(entries: readonly PaletteEntry[], typed: string): readonly PaletteEntry[] {
  const words = folded(typed).split(/\s+/).filter(Boolean);
  return entries.filter(({ label }) => {
    const text = folded(label);
    return words.every((word) => text.includes(word));
  });
}
