import type { BoardHeld } from "@app/types/modules/boards/dto";
import type { ScreenFaultDTO, ScreenWarningDTO } from "@app/types/modules/screens/dto";
import { and, isNull, sql } from "drizzle-orm";
import { type Grant, grantAccess } from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import type { Loads } from "../html";
import type { FileIds } from "../ids";
import { type DrawingFailure, screens } from "../schema";

/* `./index.ts` exports of this file what the module reads. */

declare module "../../../db/tenant" {
  interface GrantReasons {
    "screens-address": "a signed address of the screens' origin names its organization, signed by the API with SCREENS_SIGNING_SECRET, so only the API made it";
  }
  interface TenantLookupReasons {
    "screens-address": "a sandboxed screen's frame, which carries no session, loads its board's files by a signed address";
  }
}

/** The organization a signed address names: the signature was checked first (`../addresses.ts`). */
export function grantOfAddress(organizationId: string): Grant {
  return grantAccess(organizationId, "screens-address");
}

export const SCREEN_COLUMNS = {
  id: screens.id,
  boardId: screens.boardId,
  pageId: screens.pageId,
  parentNodeId: screens.parentNodeId,
  held: screens.held,
  title: screens.title,
  path: screens.path,
  fileKey: screens.fileKey,
  fileSha256: screens.fileSha256,
  sizeBytes: screens.sizeBytes,
  warnings: screens.warnings,
  parts: screens.parts,
  loads: screens.loads,
  fileIds: screens.fileIds,
  imageKey: screens.imageKey,
  imageLargeKey: screens.imageLargeKey,
  imageThumbKey: screens.imageThumbKey,
  imageSharpKey: screens.imageSharpKey,
  imageSharpAt: screens.imageSharpAt,
  imageDrawnAt: screens.imageDrawnAt,
  imageWebpAt: screens.imageWebpAt,
  clipKey: screens.clipKey,
  clipAt: screens.clipAt,
  contentRevision: screens.contentRevision,
  imageRevision: screens.imageRevision,
  imageW: screens.imageW,
  imageH: screens.imageH,
  imageFailure: screens.imageFailure,
  x: screens.x,
  y: screens.y,
  w: screens.w,
  h: screens.h,
  frameH: screens.frameH,
  starts: screens.starts,
  drawnWarnings: screens.drawnWarnings,
  drawnFaults: screens.drawnFaults,
  viewportSized: screens.viewportSized,
  writtenByAgentLinkId: screens.writtenByAgentLinkId,
  writtenAt: screens.writtenAt,
  archivedAt: screens.archivedAt,
  heldBy: screens.heldBy,
  revision: screens.revision,
};

export type ScreenRow = {
  id: string;
  boardId: string;
  pageId: string;
  parentNodeId: string | null;
  held: BoardHeld | null;
  title: string;
  path: string;
  fileKey: ObjectKey;
  fileSha256: string;
  sizeBytes: number;
  warnings: ScreenWarningDTO[];
  parts: string[];
  loads: Loads | null;
  fileIds: FileIds | null;
  imageKey: ObjectKey | null;
  imageLargeKey: ObjectKey | null;
  imageThumbKey: ObjectKey | null;
  imageSharpKey: ObjectKey | null;
  imageSharpAt: Date | null;
  imageDrawnAt: Date | null;
  imageWebpAt: Date | null;
  clipKey: ObjectKey | null;
  clipAt: Date | null;
  contentRevision: number;
  imageRevision: number | null;
  imageW: number | null;
  imageH: number | null;
  imageFailure: DrawingFailure | null;
  x: number;
  y: number;
  w: number;
  h: number;
  frameH: number;
  starts: boolean;
  drawnWarnings: ScreenWarningDTO[];
  drawnFaults: ScreenFaultDTO[];
  viewportSized: boolean;
  writtenByAgentLinkId: string | null;
  writtenAt: Date;
  archivedAt: Date | null;
  heldBy: string | null;
  revision: number;
};

/** Shown on its board: neither archived, nor waiting with what holds it. */
export const shown = () => and(isNull(screens.archivedAt), isNull(screens.heldBy));

/** Whether its image shows another content or size than the screen's (`imageStale`). */
export const imageIsStale = () =>
  sql`(${screens.imageRevision} is null or ${screens.imageRevision} < ${screens.contentRevision} or ${screens.imageW} is distinct from ${screens.w} or ${screens.imageH} is distinct from ${screens.h})`;

/** Whether no drawing waits for a screen at that content: it is drawn, or was given up on. */
export const settledAt = ({ imageFailure: failure, ...row }: ScreenRow, content: number) =>
  (row.imageRevision === content && row.imageW === row.w && row.imageH === row.h) ||
  (failure?.settled && failure.revision === content && failure.w === row.w);

/** What a write goes over, beside the file it was read with (`base`). */
export interface Writing {
  linkId: string | null;
  base?: string;
  /** `any`: whatever is there, as its sender asked. `none`: a file there is refused, `FileTaken`. */
  over?: "any" | "none";
}
