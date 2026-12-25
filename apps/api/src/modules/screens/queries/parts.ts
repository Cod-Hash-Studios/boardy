import { asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { one, oneOrNull } from "../../../db/returning";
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
import type { Loads } from "../html";
import { screenParts } from "../schema";

const PART_COLUMNS = {
  id: screenParts.id,
  boardId: screenParts.boardId,
  path: screenParts.path,
  fileKey: screenParts.fileKey,
  fileSha256: screenParts.fileSha256,
  sizeBytes: screenParts.sizeBytes,
  loads: screenParts.loads,
  writtenByAgentLinkId: screenParts.writtenByAgentLinkId,
  archivedAt: screenParts.archivedAt,
  revision: screenParts.revision,
};

export type PartRow = {
  id: string;
  boardId: string;
  path: string;
  fileKey: ObjectKey;
  fileSha256: string;
  sizeBytes: number;
  loads: Loads | null;
  writtenByAgentLinkId: string | null;
  archivedAt: Date | null;
  revision: number;
};

export async function lockPartAt(
  grant: Grant,
  boardId: string,
  path: string,
  tx: Executor,
): Promise<PartRow | null> {
  return oneOrNull(
    locked(
      screenParts,
      tx
        .select(PART_COLUMNS)
        .from(screenParts)
        .where(
          scoped(screenParts, grant, eq(screenParts.boardId, boardId), eq(screenParts.path, path)),
        )
        .limit(1),
    ),
  );
}

export async function partsOfBoard(
  grant: Grant,
  boardId: string,
  paths?: readonly string[],
  tx: Executor = executor(),
): Promise<PartRow[]> {
  if (paths && paths.length === 0) return [];
  return tx
    .select(PART_COLUMNS)
    .from(screenParts)
    .where(
      scoped(
        screenParts,
        grant,
        eq(screenParts.boardId, boardId),
        paths ? inArray(screenParts.path, [...paths]) : undefined,
        isNull(screenParts.archivedAt),
      ),
    )
    .orderBy(asc(screenParts.path));
}

/** The live parts of some boards, by board and path. */
export async function partPlaces(
  grant: Grant,
  boardIds: readonly string[],
): Promise<{ boardId: string; path: string; fileSha256: string }[]> {
  return executor()
    .select({
      boardId: screenParts.boardId,
      path: screenParts.path,
      fileSha256: screenParts.fileSha256,
    })
    .from(screenParts)
    .where(
      scoped(
        screenParts,
        grant,
        inArray(screenParts.boardId, boardIds),
        isNull(screenParts.archivedAt),
      ),
    )
    .orderBy(asc(screenParts.boardId), asc(screenParts.path));
}

/** A board's parts found from a signed address, in a live organization alone: those its page reads. */
export async function partsOfAddress(
  organizationId: string,
  boardId: string,
  paths: readonly string[],
): Promise<PartRow[]> {
  if (paths.length === 0) return [];
  return executor()
    .select(PART_COLUMNS)
    .from(screenParts)
    .where(
      tenantFrom(
        "screens-address",
        screenParts,
        eq(screenParts.organizationId, organizationId),
        eq(screenParts.boardId, boardId),
        inArray(screenParts.path, [...paths]),
        isNull(screenParts.archivedAt),
      ),
    );
}

export async function insertPart(
  grant: Grant,
  values: {
    boardId: string;
    path: string;
    fileKey: ObjectKey;
    fileSha256: string;
    sizeBytes: number;
    loads: Loads | null;
    writtenByAgentLinkId: string | null;
  },
  tx: Executor,
): Promise<PartRow> {
  return one(
    tx.insert(screenParts).values(scopedValues(grant, values)).returning(PART_COLUMNS),
    "the part inserted",
  );
}

export async function rewritePart(
  grant: Grant,
  id: string,
  values: {
    fileKey: ObjectKey;
    fileSha256: string;
    sizeBytes: number;
    loads: Loads | null;
    writtenByAgentLinkId: string | null;
  },
  tx: Executor,
): Promise<PartRow> {
  return one(
    tx
      .update(screenParts)
      .set({
        ...values,
        archivedAt: null,
        writtenAt: sql`now()`,
        revision: bumpRevision(screenParts.revision),
      })
      .where(scoped(screenParts, grant, eq(screenParts.id, id)))
      .returning(PART_COLUMNS),
    "the part the write holds locked",
  );
}
