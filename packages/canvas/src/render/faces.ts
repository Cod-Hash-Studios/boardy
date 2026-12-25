import type { Face, Run } from "./scene";

/** The CSS `font` some words are measured and drawn in. */
export function fontOf({ face, bold, italic }: Omit<Run, "text" | "x" | "y" | "w">, size: number) {
  return `${italic ? "italic " : ""}${bold ? "700 " : ""}${size}px ${face.family}`;
}

/** Reads a face's file. Refused, the words are written in the machine's own face. */
export async function loadFace({ family, url }: Face, fonts: FontFaceSet): Promise<void> {
  if (!url) return;
  // Asked for twice, it is read once.
  const known = [...fonts].find((one) => one.family === family);
  const face = known ?? new FontFace(family, `url(${url})`);
  if (!known) fonts.add(face);
  await face.load().catch(() => fonts.delete(face));
}
