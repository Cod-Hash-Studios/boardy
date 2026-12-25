import { and, eq, or, sql } from "drizzle-orm";
import { oneOrNull } from "../../../db/returning";
import { bumpRevision } from "../../../db/revision";
import {
  type Executor,
  executor,
  type Grant,
  scoped,
  scopedValues,
  tenantFrom,
} from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import type { Loads } from "../html";
import { variablesSheets } from "../schema";
import type { Writing } from "./shared";

export async function findVariables(
  grant: Grant,
  projectId: string,
  tx: Executor = executor(),
): Promise<{
  fileKey: ObjectKey;
  fileSha256: string;
  sizeBytes: number;
  loads: Loads | null;
  writtenByAgentLinkId: string | null;
  previousFileKey: ObjectKey | null;
} | null> {
  return oneOrNull(
    tx
      .select({
        fileKey: variablesSheets.fileKey,
        fileSha256: variablesSheets.fileSha256,
        sizeBytes: variablesSheets.sizeBytes,
        loads: variablesSheets.loads,
        writtenByAgentLinkId: variablesSheets.writtenByAgentLinkId,
        previousFileKey: variablesSheets.previousFileKey,
      })
      .from(variablesSheets)
      .where(scoped(variablesSheets, grant, eq(variablesSheets.projectId, projectId)))
      .limit(1),
  );
}

export async function variablesOfAddress(
  organizationId: string,
  projectId: string,
): Promise<{ fileKey: ObjectKey } | null> {
  return oneOrNull(
    executor()
      .select({ fileKey: variablesSheets.fileKey })
      .from(variablesSheets)
      .where(
        tenantFrom(
          "screens-address",
          variablesSheets,
          eq(variablesSheets.organizationId, organizationId),
          eq(variablesSheets.projectId, projectId),
        ),
      )
      .limit(1),
  );
}

/**
 * Written whole. What another writer left is kept as the sheet's previous one, for whoever has to take
 * it back; the writer's own earlier ones are no longer named, and the sweep takes their files.
 */
export async function upsertVariables(
  grant: Grant,
  values: {
    projectId: string;
    fileKey: ObjectKey;
    fileSha256: string;
    sizeBytes: number;
    loads: Loads | null;
    writtenByAgentLinkId: string | null;
  },
  tx: Executor,
  /** What its writer may write over (`judgeOver`): any other sheet is kept, and `false` answered. */
  over: Pick<Writing, "base" | "over">,
): Promise<boolean> {
  const mine = values.writtenByAgentLinkId;
  const replaced =
    over.over === "any"
      ? undefined
      : over.over === "none"
        ? sql`false`
        : or(
            eq(variablesSheets.fileSha256, values.fileSha256),
            over.base !== undefined
              ? eq(variablesSheets.fileSha256, over.base)
              : mine === null
                ? undefined
                : eq(variablesSheets.writtenByAgentLinkId, mine),
          );
  const written = await tx
    .insert(variablesSheets)
    .values(scopedValues(grant, values))
    .onConflictDoUpdate({
      target: variablesSheets.projectId,
      set: {
        fileKey: values.fileKey,
        fileSha256: values.fileSha256,
        sizeBytes: values.sizeBytes,
        loads: values.loads,
        writtenByAgentLinkId: mine,
        previousFileKey: sql`case when ${variablesSheets.writtenByAgentLinkId} is distinct from ${mine}::uuid
          and ${variablesSheets.fileSha256} <> ${values.fileSha256}
          then ${variablesSheets.fileKey} else ${variablesSheets.previousFileKey} end`,
        revision: bumpRevision(variablesSheets.revision),
      },
      setWhere: and(eq(variablesSheets.organizationId, grant.organizationId), replaced),
    })
    .returning({ projectId: variablesSheets.projectId });
  return written.length > 0;
}

export async function deleteVariables(
  grant: Grant,
  projectId: string,
  tx: Executor,
): Promise<void> {
  await tx
    .delete(variablesSheets)
    .where(scoped(variablesSheets, grant, eq(variablesSheets.projectId, projectId)));
}
