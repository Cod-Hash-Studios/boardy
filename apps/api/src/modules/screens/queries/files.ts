import { eq, inArray } from "drizzle-orm";
import { type Executor, type Grant, scoped, scopedValues } from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import { boardFiles, screenFileRefs, screenParts, screens } from "../schema";

export async function insertFileRef(
  grant: Grant,
  values: { fileKey: ObjectKey; screenId: string; sizeBytes: number },
  tx: Executor,
): Promise<void> {
  await tx.insert(screenFileRefs).values(scopedValues(grant, values));
}

/** The file a screen names, in place of the one it named. */
export async function setFileRef(
  grant: Grant,
  values: { fileKey: ObjectKey; screenId: string; sizeBytes: number },
  tx: Executor,
): Promise<void> {
  await tx
    .delete(screenFileRefs)
    .where(scoped(screenFileRefs, grant, eq(screenFileRefs.screenId, values.screenId)));
  await insertFileRef(grant, values, tx);
}

/** The sizes of files screens or parts of the organization name, by key. */
export async function fileSizes(
  grant: Grant,
  keys: readonly ObjectKey[],
  tx: Executor,
): Promise<Map<ObjectKey, number>> {
  if (keys.length === 0) return new Map();
  const [ofScreens, ofParts, ofRefs, ofBoards] = await Promise.all([
    tx
      .select({ key: screens.fileKey, size: screens.sizeBytes })
      .from(screens)
      .where(scoped(screens, grant, inArray(screens.fileKey, [...keys]))),
    tx
      .select({ key: screenParts.fileKey, size: screenParts.sizeBytes })
      .from(screenParts)
      .where(scoped(screenParts, grant, inArray(screenParts.fileKey, [...keys]))),
    tx
      .select({ key: screenFileRefs.fileKey, size: screenFileRefs.sizeBytes })
      .from(screenFileRefs)
      .where(scoped(screenFileRefs, grant, inArray(screenFileRefs.fileKey, [...keys]))),
    // A board's image a version's objects name.
    tx
      .select({ key: boardFiles.fileKey, size: boardFiles.sizeBytes })
      .from(boardFiles)
      .where(scoped(boardFiles, grant, inArray(boardFiles.fileKey, [...keys]))),
  ]);
  return new Map(
    [...ofBoards, ...ofRefs, ...ofParts, ...ofScreens].map((row) => [row.key, row.size]),
  );
}
