import { asc, eq, inArray, sql } from "drizzle-orm";
import { oneOrNull } from "../../../db/returning";
import { bumpRevision } from "../../../db/revision";
import {
  type Executor,
  executor,
  type Grant,
  locked,
  scoped,
  scopedValues,
  tenantFrom,
} from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import { screenAssets } from "../schema";

const ASSET_COLUMNS = {
  name: screenAssets.name,
  fileKey: screenAssets.fileKey,
  fileSha256: screenAssets.fileSha256,
  mediaType: screenAssets.mediaType,
  sizeBytes: screenAssets.sizeBytes,
};

export type AssetRow = {
  name: string;
  fileKey: ObjectKey;
  fileSha256: string;
  mediaType: string;
  sizeBytes: number;
};

export async function assetsOfProject(
  grant: Grant,
  projectId: string,
  names?: readonly string[],
  tx: Executor = executor(),
): Promise<AssetRow[]> {
  if (names && names.length === 0) return [];
  return tx
    .select(ASSET_COLUMNS)
    .from(screenAssets)
    .where(
      scoped(
        screenAssets,
        grant,
        eq(screenAssets.projectId, projectId),
        names ? inArray(screenAssets.name, [...names]) : undefined,
      ),
    )
    .orderBy(asc(screenAssets.name));
}

export async function assetOfAddress(
  organizationId: string,
  projectId: string,
  name: string,
): Promise<AssetRow | null> {
  return oneOrNull(
    executor()
      .select(ASSET_COLUMNS)
      .from(screenAssets)
      .where(
        tenantFrom(
          "screens-address",
          screenAssets,
          eq(screenAssets.organizationId, organizationId),
          eq(screenAssets.projectId, projectId),
          eq(screenAssets.name, name),
        ),
      )
      .limit(1),
  );
}

export async function lockAsset(
  grant: Grant,
  projectId: string,
  name: string,
  tx: Executor,
): Promise<AssetRow | null> {
  return oneOrNull(
    locked(
      screenAssets,
      tx
        .select(ASSET_COLUMNS)
        .from(screenAssets)
        .where(
          scoped(
            screenAssets,
            grant,
            eq(screenAssets.projectId, projectId),
            eq(screenAssets.name, name),
          ),
        )
        .limit(1),
    ),
  );
}

/** An asset named by its file; `false` when the project has that name and `overwrite` is not asked. */
export async function upsertAsset(
  grant: Grant,
  values: {
    projectId: string;
    name: string;
    fileKey: ObjectKey;
    fileSha256: string;
    mediaType: string;
    sizeBytes: number;
  },
  overwrite: boolean,
  tx: Executor,
): Promise<boolean> {
  const insert = tx.insert(screenAssets).values(scopedValues(grant, values));
  const target = [screenAssets.projectId, screenAssets.name];
  if (!overwrite) {
    const made = await insert
      .onConflictDoNothing({ target })
      .returning({ name: screenAssets.name });
    return made.length > 0;
  }
  await insert.onConflictDoUpdate({
    target,
    set: {
      fileKey: values.fileKey,
      fileSha256: values.fileSha256,
      mediaType: values.mediaType,
      sizeBytes: values.sizeBytes,
      writtenAt: sql`now()`,
      revision: bumpRevision(screenAssets.revision),
    },
    setWhere: eq(screenAssets.organizationId, grant.organizationId),
  });
  return true;
}
