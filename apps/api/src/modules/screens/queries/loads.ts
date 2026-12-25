import { asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  scoped,
} from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import type { Loads } from "../html";
import { screenParts, screens, variablesSheets } from "../schema";
import type { PartRow } from "./parts";
import { type ScreenRow, shown } from "./shared";

declare module "../../../db/tenant" {
  interface GrantReasons {
    "screens-loads-fill": "the cleanup reads a file in the organization its own row names, to keep beside it what it loads";
  }
  interface CrossTenantReasons {
    "screens-loads-fill": {
      kind: "job";
      why: "the cleanup finds, in every organization, the files whose loads no release has read yet";
    };
  }
}

/** What the shown screens of some boards load, by themselves or by the parts they include. */
export async function loadsOfScreens(
  grant: Grant,
  boardIds: readonly string[],
  tx: Executor = executor(),
): Promise<Pick<ScreenRow, "id" | "boardId" | "parts" | "loads" | "fileSha256">[]> {
  if (boardIds.length === 0) return [];
  return tx
    .select({
      id: screens.id,
      boardId: screens.boardId,
      parts: screens.parts,
      loads: screens.loads,
      fileSha256: screens.fileSha256,
    })
    .from(screens)
    .where(scoped(screens, grant, inArray(screens.boardId, boardIds), shown()))
    .orderBy(asc(screens.id));
}

export async function loadsOfParts(
  grant: Grant,
  boardIds: readonly string[],
  tx: Executor = executor(),
): Promise<Pick<PartRow, "boardId" | "path" | "loads" | "fileSha256">[]> {
  if (boardIds.length === 0) return [];
  return tx
    .select({
      boardId: screenParts.boardId,
      path: screenParts.path,
      loads: screenParts.loads,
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
    );
}

/** A file whose loads are not kept, or not whole, or are of another file than its row's. */
export interface UnreadFile {
  id: string;
  organizationId: string;
  fileKey: ObjectKey;
  fileSha256: string;
}

const unread = (table: typeof screens | typeof screenParts | typeof variablesSheets) =>
  sql`(${table.loads} ->> 'sha256' is distinct from ${table.fileSha256} or ${table.loads} -> 'links' is null)`;

/** The unread files of a kind, a batch at a time: screens, parts, then sheets (by their project). */
export async function unreadFiles(
  kind: "screen" | "part" | "sheet",
  after: string | null,
  limit: number,
): Promise<UnreadFile[]> {
  const table = { screen: screens, part: screenParts, sheet: variablesSheets }[kind];
  const id = "projectId" in table ? table.projectId : table.id;
  return executor()
    .select({
      id,
      organizationId: table.organizationId,
      fileKey: table.fileKey,
      fileSha256: table.fileSha256,
    })
    .from(table)
    .where(
      crossTenant("screens-loads-fill", unread(table), after ? sql`${id} > ${after}` : undefined),
    )
    .orderBy(asc(id))
    .limit(limit);
}

/** What a file loads, kept only while its row still names that file. */
export async function recordLoads(
  organizationId: string,
  kind: "screen" | "part" | "sheet",
  id: string,
  loads: Loads,
): Promise<void> {
  const grant = grantOfFill(organizationId);
  const table = { screen: screens, part: screenParts, sheet: variablesSheets }[kind];
  await executor()
    .update(table)
    .set({ loads })
    .where(
      scoped(
        table,
        grant,
        eq("projectId" in table ? table.projectId : table.id, id),
        eq(table.fileSha256, loads.sha256),
      ),
    );
}

export function grantOfFill(organizationId: string): Grant {
  return grantAccess(organizationId, "screens-loads-fill");
}
