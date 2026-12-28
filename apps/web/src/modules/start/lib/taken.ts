import { startReferenceSchema } from "@app/types/modules/start/dto";

/** An address the person's agent may read: https alone (STA-06). */
export const isPage = (url: string) =>
  startReferenceSchema.safeParse({ kind: "link", id: crypto.randomUUID(), url }).success;

/** An image's own size, or nothing of a file no browser draws. */
export async function sizeOf(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    bitmap.close();
    return { width, height };
  } catch {
    return null;
  }
}
