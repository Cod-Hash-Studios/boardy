import { eq, sql } from "drizzle-orm";
import { type Executor, executor, unscoped } from "../../../db/tenant";
import { mirroredFonts } from "../schema";

/** A font file kept from its source, by its path under `fonts/`. */
export async function findMirroredFont(
  path: string,
  tx: Executor = executor(),
): Promise<{ mediaType: string; bytes: Uint8Array } | null> {
  const [row] = await tx
    .select({ mediaType: mirroredFonts.mediaType, bytes: mirroredFonts.bytes })
    .from(mirroredFonts)
    .where(unscoped(mirroredFonts, eq(mirroredFonts.path, path)));
  return row ?? null;
}

/** The bytes of every font file kept, read from each value's header alone. */
export async function mirroredFontBytes(tx: Executor = executor()): Promise<number> {
  const [row] = await tx
    .select({ bytes: sql<string>`coalesce(sum(octet_length(${mirroredFonts.bytes})), 0)` })
    .from(mirroredFonts)
    .where(unscoped(mirroredFonts));
  return Number(row?.bytes ?? 0);
}

/** Keeps a font file read from its source. Two requests that read it at once keep the first. */
export async function keepMirroredFont(
  file: { path: string; mediaType: string; bytes: Uint8Array },
  tx: Executor = executor(),
): Promise<void> {
  await tx.insert(mirroredFonts).values(file).onConflictDoNothing({ target: mirroredFonts.path });
}
