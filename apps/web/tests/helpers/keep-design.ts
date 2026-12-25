import type { KeepDesign } from "@/lib/design-change";

/** A board's undo, as its panels are given it: the changes taken back from where they were made. */
export function keepingDesign() {
  const undone: (string | null)[] = [];
  const keep: KeepDesign = async (_path, write) => {
    const made = await write((sha256) => sha256);
    return made && { sha256: made.sha256, undo: () => undone.push(made.id) };
  };
  return { keep, undone };
}
