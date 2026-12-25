import type { TableDescriptor } from "../../db/table-descriptor";
import {
  boardFiles,
  boardPreviews,
  mirroredFonts,
  pageSheets,
  pageTiles,
  screenAssets,
  screenExports,
  screenFileRefs,
  screenParts,
  screens,
  sectionImages,
  variablesSheets,
} from "./schema";

const HELD =
  "the subject of an archive entry, its board or its project: of two tables, cleared or purged with it";

const BY_AGENT =
  "the agent link that wrote it, of `agents`, a module above; a link withdrawn leaves the row its writer's id";

/**
 * Listed by `db/tables.ts`. Locked after the boards' pages and nodes a batch holds and the archives'
 * entry a restore holds, so a screen moved by a batch or brought back by a restore never waits crosswise.
 */
export const SCREENS_TABLES = [
  {
    table: screens,
    tenancy: "tenant",
    lockRank: 11,
    objectColumns: [
      { column: screens.fileKey, purpose: "screens.file" },
      { column: screens.imageKey, purpose: "screens.image" },
      { column: screens.imageLargeKey, purpose: "screens.image" },
      { column: screens.imageThumbKey, purpose: "screens.image" },
      { column: screens.imageSharpKey, purpose: "screens.image" },
      { column: screens.clipKey, purpose: "screens.clip" },
    ],
    unkeyed: [
      {
        column: screens.parentNodeId,
        reason:
          "a zone or a section purged takes its screens through `screens`' archive subscriber; a composite key set null would null the organization too",
      },
      { column: screens.writtenByAgentLinkId, reason: BY_AGENT },
      {
        column: screens.imageClaimedBy,
        reason: "a pg-boss job's id, of the queue's own schema, which no key of ours reaches",
      },
      {
        column: screens.heldBy,
        reason:
          "the subject of an archive entry, a project, a board, a page, a zone or a section: of several tables, cleared or purged with it",
      },
    ],
  },
  {
    table: screenFileRefs,
    tenancy: "tenant",
    lockRank: 12,
    objectColumns: [{ column: screenFileRefs.fileKey, purpose: "screens.file" }],
    unkeyed: [
      {
        column: screenFileRefs.versionId,
        reason: "a named version's, whose table comes with `versions`, which releases it",
      },
    ],
  },
  {
    table: screenParts,
    tenancy: "tenant",
    lockRank: 11,
    objectColumns: [{ column: screenParts.fileKey, purpose: "screens.file" }],
    unkeyed: [
      { column: screenParts.writtenByAgentLinkId, reason: BY_AGENT },
      { column: screenParts.heldBy, reason: HELD },
    ],
  },
  {
    table: boardFiles,
    tenancy: "tenant",
    // After the board a batch holds: a batch claims its images under the board's lock.
    lockRank: 11,
    objectColumns: [{ column: boardFiles.fileKey, purpose: "screens.board-file" }],
    unkeyed: [{ column: boardFiles.heldBy, reason: HELD }],
  },
  {
    table: boardPreviews,
    tenancy: "tenant",
    objectColumns: [{ column: boardPreviews.imageKey, purpose: "screens.image" }],
  },
  {
    table: sectionImages,
    tenancy: "tenant",
    objectColumns: [{ column: sectionImages.imageKey, purpose: "screens.image" }],
  },
  {
    table: pageSheets,
    tenancy: "tenant",
    objectColumns: [{ column: pageSheets.imageKey, purpose: "screens.image" }],
  },
  {
    table: pageTiles,
    tenancy: "tenant",
    objectColumns: [{ column: pageTiles.imageKey, purpose: "screens.image" }],
  },
  {
    table: variablesSheets,
    tenancy: "tenant",
    lockRank: 11,
    objectColumns: [
      { column: variablesSheets.fileKey, purpose: "screens.variables" },
      { column: variablesSheets.previousFileKey, purpose: "screens.variables" },
    ],
    unkeyed: [
      { column: variablesSheets.writtenByAgentLinkId, reason: BY_AGENT },
      { column: variablesSheets.heldBy, reason: HELD },
    ],
  },
  {
    table: screenAssets,
    tenancy: "tenant",
    lockRank: 11,
    objectColumns: [{ column: screenAssets.fileKey, purpose: "screens.asset" }],
    unkeyed: [{ column: screenAssets.heldBy, reason: HELD }],
  },
  {
    table: screenExports,
    tenancy: "tenant",
    lockRank: 11,
    objectColumns: [{ column: screenExports.fileKey, purpose: "screens.export" }],
  },
  { table: mirroredFonts, tenancy: "global" },
] as const satisfies readonly TableDescriptor[];
