import type { ElementNameDTO } from "@app/types/modules/screens/dto";
import { eachOf } from "../../../common/each-of";
import type { Grant, Tx } from "../../../db/tenant";
import { lockBoard, lockPage } from "../../boards";
import { elementsOf } from "../elements";
import { loadsIn } from "../html";
import { fileIdsOf, heldIds, idsOf, sameVersions, withIdAt } from "../ids";
import { nameOf } from "../names";
import { findScreen, lockScreen, type ScreenRow, setFileIds, setFileRef } from "../queries";
import { placeUnder } from "../work";
import { READS, readHtml, type StoredFile, storeFile } from "./common";

const textOf = (grant: Grant, row: ScreenRow) => readHtml(grant, row.fileKey);

/** What is written or shown of a screen since an instant: a place on it may be another thing's. */
const changedSince = (row: ScreenRow, since: Date) =>
  row.writtenAt > since || row.imageDrawnAt === null || row.imageDrawnAt > since;

/** An element found under a place, and its id, written in the file once `keep` is called. */
export interface ElementUnder {
  element: ElementNameDTO & { id: string };
  /** `false`, and nothing written, when the screen's file is no longer the one read. */
  keep: (tx: Tx) => Promise<boolean>;
}

/**
 * The element a screen shows at a place, a share of its width and height, as it was at `since`;
 * `null` where the file writes none, or once the screen changed. Its id is the file's (0033), given
 * if it had none: the version before is then one with it, so whoever read that one still writes.
 */
export async function elementUnder(
  grant: Grant,
  at: { screenId: string; x: number; y: number; since: Date },
): Promise<ElementUnder | null> {
  const row = await findScreen(grant, at.screenId);
  if (!row || row.archivedAt || row.heldBy || changedSince(row, at.since)) return null;
  const place = await placeUnder(grant, row, at);
  if (place === null) return null;
  const html = await textOf(grant, row);
  const given = withIdAt(html, place);
  const file = elementsOf(html);
  const element = file.elements[place];
  if (!given || !element) return null;
  const ids = given.html === html ? null : await storeIds(grant, row, given.html);
  const keep = async (tx: Tx) => {
    // The lock ranks (`../tables.ts`): the board, the page, then the screen.
    if (!(await lockBoard(grant, row.boardId, tx))) return false;
    if (!(await lockPage(grant, row.pageId, tx))) return false;
    const now = await lockScreen(grant, row.id, tx);
    if (now?.fileSha256 !== row.fileSha256) return false;
    await ids?.write(now, tx);
    return true;
  };
  return { element: { id: given.id, ...nameOf(file, element) }, keep };
}

/**
 * A screen's file with ids given to some of its elements, stored; `write` puts it in the screen,
 * which the caller holds locked with the file `row` names. The version before is then one with it.
 */
export async function storeIds(
  grant: Grant,
  row: ScreenRow,
  html: string,
): Promise<{ file: StoredFile; write: (held: ScreenRow, tx: Tx) => Promise<void> }> {
  const bytes = new TextEncoder().encode(html);
  const stored = await storeFile(grant, "screens.file", bytes, "text/html");
  const write = async (now: ScreenRow, tx: Tx) => {
    await setFileIds(
      grant,
      row.id,
      {
        fileKey: stored.key,
        fileSha256: stored.sha256,
        sizeBytes: stored.bytes,
        loads: loadsIn(html, stored.sha256),
        fileIds: fileIdsOf(stored.sha256, idsOf(html), [...sameVersions(now), row.fileSha256]),
      },
      tx,
    );
    await setFileRef(grant, { fileKey: stored.key, screenId: row.id, sizeBytes: stored.bytes }, tx);
  };
  return { file: stored, write };
}

/**
 * The ids each screen's file holds, read in the file where its row does not say (a version brought
 * back). A screen whose file is not read is left out: nothing of it is said lost.
 */
export async function idsOfScreens(
  grant: Grant,
  rows: readonly ScreenRow[],
): Promise<Map<string, ReadonlySet<string>>> {
  const found = await eachOf(rows, READS, async (row) => {
    const ids = heldIds(row) ?? (await textOf(grant, row).then(idsOf, () => null));
    return ids ? [[row.id, new Set(ids)] as const] : [];
  });
  return new Map(found.flat());
}
