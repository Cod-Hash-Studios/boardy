import type { ExportFailure, ExportKind, ExportStatus } from "@app/types/modules/screens/enums";
import type { CreateExportInput } from "@app/types/modules/screens/inputs";
import { and, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { hasPassed, olderThan } from "../../../db/age";
import { one, oneOrNull } from "../../../db/returning";
import { bumpRevision } from "../../../db/revision";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  scoped,
  scopedValues,
  tenantFrom,
} from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import { screenExports } from "../schema";

declare module "../../../db/tenant" {
  interface CrossTenantReasons {
    "screens-exports-expiry": {
      kind: "retention";
      why: "screens-exports-sweep deletes every export past its 24 hours, in every organization";
    };
  }
}

const EXPORT_COLUMNS = {
  id: screenExports.id,
  boardId: screenExports.boardId,
  requestedBy: screenExports.requestedBy,
  kind: screenExports.kind,
  request: screenExports.request,
  status: screenExports.status,
  failure: screenExports.failure,
  fileKey: screenExports.fileKey,
  mediaType: screenExports.mediaType,
  createdAt: screenExports.createdAt,
  expiresAt: screenExports.expiresAt,
  revision: screenExports.revision,
};

export type ExportRow = {
  id: string;
  boardId: string;
  requestedBy: string;
  kind: ExportKind;
  request: CreateExportInput;
  status: ExportStatus;
  failure: ExportFailure | null;
  fileKey: ObjectKey | null;
  mediaType: string | null;
  createdAt: Date;
  expiresAt: Date | null;
  revision: number;
};

export async function insertExport(
  grant: Grant,
  values: { boardId: string; requestedBy: string; kind: ExportKind; request: CreateExportInput },
  tx: Executor,
): Promise<ExportRow> {
  return one(
    tx.insert(screenExports).values(scopedValues(grant, values)).returning(EXPORT_COLUMNS),
    "the export inserted",
  );
}

/** The exports a person waits on. */
export async function countPendingExports(
  grant: Grant,
  personId: string,
  tx: Executor,
): Promise<number> {
  const [row] = await tx
    .select({ count: count() })
    .from(screenExports)
    .where(
      scoped(
        screenExports,
        grant,
        eq(screenExports.requestedBy, personId),
        eq(screenExports.status, "pending"),
      ),
    );
  return row?.count ?? 0;
}

/** Not past its 24 hours. */
export async function findExport(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<ExportRow | null> {
  return oneOrNull(
    tx
      .select(EXPORT_COLUMNS)
      .from(screenExports)
      .where(
        scoped(
          screenExports,
          grant,
          eq(screenExports.id, id),
          sql`(${screenExports.expiresAt} is null or ${screenExports.expiresAt} > now())`,
        ),
      )
      .limit(1),
  );
}

export async function exportOfAddress(
  organizationId: string,
  id: string,
): Promise<{ fileKey: ObjectKey | null; mediaType: string | null } | null> {
  return oneOrNull(
    executor()
      .select({ fileKey: screenExports.fileKey, mediaType: screenExports.mediaType })
      .from(screenExports)
      .where(
        tenantFrom(
          "screens-address",
          screenExports,
          eq(screenExports.organizationId, organizationId),
          eq(screenExports.id, id),
          eq(screenExports.status, "ready"),
          sql`${screenExports.expiresAt} > now()`,
        ),
      )
      .limit(1),
  );
}

export async function finishExport(
  grant: Grant,
  id: string,
  result: { fileKey: ObjectKey; mediaType: string } | ExportFailure,
  hours: number,
  tx: Executor,
): Promise<void> {
  await tx
    .update(screenExports)
    .set(
      typeof result === "object"
        ? {
            status: "ready",
            fileKey: result.fileKey,
            mediaType: result.mediaType,
            expiresAt: sql`now() + make_interval(hours => ${hours})`,
            revision: bumpRevision(screenExports.revision),
          }
        : {
            status: "failed",
            failure: result,
            expiresAt: sql`now() + make_interval(hours => ${hours})`,
            revision: bumpRevision(screenExports.revision),
          },
    )
    .where(
      scoped(screenExports, grant, eq(screenExports.id, id), eq(screenExports.status, "pending")),
    );
}

/** Exports past their 24 hours, and pending ones a day old whose job was lost, a batch at a time. */
export async function deleteExpiredExports(limit: number): Promise<{ id: string }[]> {
  const due = executor()
    .select({ id: screenExports.id })
    .from(screenExports)
    .where(
      crossTenant(
        "screens-exports-expiry",
        or(
          hasPassed(screenExports.expiresAt),
          and(isNull(screenExports.expiresAt), olderThan(screenExports.createdAt, { hours: 24 })),
        ),
      ),
    )
    .limit(limit);
  return executor()
    .delete(screenExports)
    .where(inArray(screenExports.id, due))
    .returning({ id: screenExports.id });
}
