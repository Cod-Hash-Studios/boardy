import { log } from "../../common/logger";
import { drain, type MaintenanceTask, rowsRead } from "../../db/batch";
import { withTransaction } from "../../db/tenant";
import { imageKeysOf, lockBoard } from "../boards";
import { loadsIn } from "./html";
import { askClip } from "./jobs";
import {
  clipsOwed,
  deleteUnusedBoardFile,
  grantOfClip,
  grantOfFill,
  grantOfSweep,
  recordLoads,
  type UnreadFile,
  unreadFiles,
  unusedBoardFiles,
  versionNames,
} from "./queries";
import { readFile } from "./service/common";
import { sweepExpiredExports } from "./work-exports";

const BATCH = 500;
const MAX_BATCHES = 100;

/**
 * A board's image no object of a live page has named for 24 hours leaves, unless an object of any of
 * its pages, archived ones included, or a version names it. Each under its
 * board's lock, which a batch placing the key takes too: the batch finds it gone, or this finds it named.
 * The store's sweep, after, takes the object no row names.
 */
export async function sweepBoardFiles(): Promise<number> {
  let deleted = 0;
  await drain({
    label: "screens.board-files",
    batchSize: BATCH,
    maxBatches: MAX_BATCHES,
    page: (after: { id: string } | null) => unusedBoardFiles(after, BATCH),
    cursorOf: ({ id }) => ({ id }),
    each: async (file) => {
      const grant = grantOfSweep(file.organizationId);
      const gone = await withTransaction(async (tx) => {
        if (!(await lockBoard(grant, file.boardId, tx))) return false;
        if ((await imageKeysOf(grant, file.boardId, "any", tx)).has(file.fileKey)) return false;
        if (await versionNames(grant, file.fileKey, tx)) return false;
        return deleteUnusedBoardFile(grant, file.id, tx);
      });
      if (gone) deleted++;
    },
  });
  return deleted;
}

const FILL_BATCH = 200;
/** As many failures in a row are the store's, not a file's: the run stops there. */
const FILL_FAILURES = 20;

/**
 * What a file loads is kept at its write (`loadsIn`); this reads the others: those written by a
 * release before it was kept, and those a version's restore brought back. A file the store does not
 * give is left for the next run.
 */
export async function fillLoads(): Promise<number> {
  let filled = 0;
  let failures = 0;
  for (const [kind, purpose] of [
    ["screen", "screens.file"],
    ["part", "screens.file"],
    ["sheet", "screens.variables"],
  ] as const) {
    await drain({
      label: `screens.loads.${kind}`,
      batchSize: FILL_BATCH,
      maxBatches: MAX_BATCHES,
      page: (after: string | null) => unreadFiles(kind, after, FILL_BATCH),
      cursorOf: ({ id }) => id,
      each: async (file: UnreadFile) => {
        try {
          const bytes = await readFile(grantOfFill(file.organizationId), purpose, file.fileKey);
          const loads = loadsIn(new TextDecoder().decode(bytes), file.fileSha256);
          await recordLoads(file.organizationId, kind, file.id, loads);
          filled++;
          failures = 0;
        } catch (error) {
          if (++failures === FILL_FAILURES) throw error;
          log.warn("a file's loads were not read, the next run reads it", { kind, error });
        }
      },
    });
  }
  return filled;
}

/**
 * A drawing's clip is asked for as the drawing is recorded; this asks for the others': those drawn by
 * a release that recorded none.
 */
export async function askClips(): Promise<number> {
  return rowsRead(
    await drain({
      label: "screens.clips",
      batchSize: BATCH,
      maxBatches: MAX_BATCHES,
      page: (after: string | null) => clipsOwed(after, BATCH),
      cursorOf: ({ id }) => id,
      each: async ({ id, organizationId }) => {
        const grant = grantOfClip(organizationId);
        await withTransaction((tx) => askClip(grant, id, tx));
      },
    }),
  );
}

export function screensMaintenance(): MaintenanceTask[] {
  return [
    { label: "exports past their 24 hours", run: sweepExpiredExports },
    { label: "boards' images no object names", run: sweepBoardFiles },
    { label: "what the screens' files load", run: fillLoads },
    { label: "the screens' clips never looked for", run: askClips },
  ];
}
