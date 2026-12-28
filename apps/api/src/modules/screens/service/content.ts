import type { PageDTO, ScreenPlaceDTO } from "@app/types/modules/boards/dto";
import { farTileName } from "@app/types/modules/screens/far";
import { enqueue } from "../../../db/jobs";
import { type Executor, type Grant, withTransaction } from "../../../db/tenant";
import {
  type BoardCovers,
  type BoardFigure,
  type BoardPreviews,
  changedSince,
  findBoard,
  findPage,
  heldAfter,
  type PageContent,
  type Skipped,
  shownNodesOf,
} from "../../boards";
import { boardFileUrl, publicationToken } from "../addresses";
import { askPreviews, drawScreenImageJob } from "../jobs";
import { inWebp, sharpOwed, toImage, toPlace, toPlay } from "../mappers";
import {
  archivedScreensIn,
  boardFilesByKey,
  countScreensOfBoards,
  coversOf,
  drawingsOwed,
  findShownScreen,
  loadsOfParts,
  lockScreensOfPage,
  placeScreen,
  previewsOf,
  reparentScreensOf,
  screenStampsOf,
  screensOfBoard,
  screensOfPages,
  sendScreensTo,
  sheetsOfPages,
  shiftScreensIn,
  startAt,
  tilesOfPages,
} from "../queries";
import { overlapping, shownAsItStands, tilePlans } from "../sheet";
import { claimImage, settleBoardFiles } from "./board-files";
import { tokenOf } from "./common";
import { prototypeOf } from "./loads";
import { filesSealOf } from "./packages";

/** The token of each page's board, read once a board. */
async function tokensOf(grant: Grant, pageIds: readonly string[], tx?: Executor) {
  const tokens = new Map<string, string>();
  const boards = new Map<string, string>();
  for (const pageId of pageIds) {
    const page = await findPage(grant, pageId, tx);
    if (!page) continue;
    let token = boards.get(page.boardId);
    if (!token) {
      const board = await findBoard(grant, page.boardId, tx);
      if (!board) continue;
      token = tokenOf(grant, board);
      boards.set(page.boardId, token);
    }
    tokens.set(pageId, token);
  }
  return tokens;
}

/** Filled into `boards`' `pageContentHook`. */
export const PAGE_CONTENT: PageContent = {
  async read(grant, pageIds, tx) {
    const [rows, tokens, sheets, tiles] = await Promise.all([
      screensOfPages(grant, pageIds, tx),
      tokensOf(grant, pageIds, tx),
      sheetsOfPages(grant, pageIds, tx),
      tilesOfPages(grant, pageIds, tx),
    ]);
    // Each page's far view: its address, and the screens that may be cut out of it, by id.
    const far = new Map(
      sheets.map((sheet) => {
        const covered = overlapping(sheet.screens);
        const whole = sheet.screens.filter((screen) => !covered.has(screen.id));
        return [
          sheet.pageId,
          {
            at: sheet.drawnAt.getTime(),
            screens: new Map(whole.map((screen) => [screen.id, screen])),
          },
        ];
      }),
    );
    // A screen in a zone or section waiting archived waits with it (`./archives.ts` holds them);
    // one whose holder was removed by a batch sits on the page.
    const byPage = new Map<string, { screens: ScreenPlaceDTO[]; far: PageDTO["far"] }>();
    /** The boards with a page whose far view, or a tile of it, is yet to be drawn: it is asked. */
    const unseen = new Set<string>();
    for (const sheet of sheets) {
      const token = tokens.get(sheet.pageId);
      if (!token) continue;
      // The tiles that show the page as its far view was drawn: one drawn from other screens, or
      // from these at other places, is not named, and the board reads none of it.
      const plans = tilePlans(sheet.screens);
      const drawn: Record<string, number> = {};
      for (const tile of tiles) {
        if (tile.pageId !== sheet.pageId) continue;
        const name = farTileName(tile.level, tile.col, tile.row);
        if (plans.get(name)?.digest === tile.digest) drawn[name] = tile.drawnAt.getTime();
      }
      if (plans.size > Object.keys(drawn).length) unseen.add(sheet.boardId);
      byPage.set(sheet.pageId, {
        screens: [],
        far: { tiles: boardFileUrl(token, `sheets/${sheet.pageId}`), drawn },
      });
    }
    for (const row of rows) {
      const token = tokens.get(row.pageId);
      if (!token) continue;
      const page = byPage.get(row.pageId) ?? { screens: [], far: null };
      const list = page.screens;
      const sheet = far.get(row.pageId);
      const kept = sheet?.screens.get(row.id);
      // Read from the far view only as it stands: moved or drawn again since, from its own thumbnail.
      list.push(
        toPlace(
          token,
          row,
          sheet && kept && shownAsItStands(kept, row)
            ? {
                url: boardFileUrl(token, `sheets/${row.pageId}.webp?v=${sheet.at}`),
                x: kept.px,
                y: kept.py,
                w: kept.pw,
                h: kept.ph,
              }
            : null,
        ),
      );
      byPage.set(row.pageId, page);
      if (!sheet && row.imageThumbKey) unseen.add(row.boardId);
      // Its images still PNGs, an earlier release's: the same job encodes them again as WebPs.
      if (row.imageKey && !inWebp(row)) unseen.add(row.boardId);
      // Drawn by a release that made no sharp image: the same job makes it.
      if (sharpOwed(row)) unseen.add(row.boardId);
    }
    // Drawn with the board's preview, in its window: a page read a hundred times asks it once.
    if (unseen.size > 0) await withTransaction((joined) => askPreviews(grant, [...unseen], joined));
    return byPage;
  },

  async apply(grant, _actor, pageId, changes, held, revision, tx, loaded) {
    if (changes.length === 0 && held.length === 0) return { applied: 0, skipped: [] };
    // The page is locked by the batch; its screens next, down their rank. Their stamps as locked are
    // what every change is judged against, before the held shifts stamp them.
    const shown = new Map((await lockScreensOfPage(grant, pageId, tx)).map((row) => [row.id, row]));
    for (const move of held)
      await shiftScreensIn(grant, pageId, move.nodeIds, move.dx, move.dy, revision, tx);
    const holders = new Set(
      (await shownNodesOf(grant, [pageId], tx))
        .filter((node) => node.kind !== "object")
        .map((node) => node.id),
    );
    let applied = 0;
    const skipped: Skipped[] = [];
    const resized: string[] = [];
    for (const change of changes) {
      const stamp = loaded ? loaded.get(change.id) : shown.get(change.id)?.placeChangedIn;
      if (changedSince(stamp, change.base)) {
        skipped.push({ id: change.id, reason: "changed", facet: "place" });
        continue;
      }
      const screen = shown.get(change.id);
      if (!screen) {
        skipped.push({ id: change.id, reason: "gone" });
        continue;
      }
      if (
        change.op === "reparentScreen" &&
        change.parentId !== null &&
        !holders.has(change.parentId)
      ) {
        skipped.push({ id: change.id, reason: "gone" });
        continue;
      }
      if (change.op === "holdScreen") {
        const held = heldAfter(screen.held, change);
        await placeScreen(grant, pageId, change.id, { held }, revision, tx);
        screen.held = held;
        applied++;
        continue;
      }
      const place =
        change.op === "moveScreen"
          ? { x: change.x, y: change.y }
          : change.op === "resizeScreen"
            ? // Its height is its content's, measured by the drawing the resize enqueues.
              { x: change.x, y: change.y, w: change.w }
            : { x: change.x, y: change.y, parentNodeId: change.parentId };
      if (await placeScreen(grant, pageId, change.id, place, revision, tx)) {
        applied++;
        if (change.op === "resizeScreen") resized.push(change.id);
      } else skipped.push({ id: change.id, reason: "gone" });
    }
    if (applied > 0 || held.length > 0) {
      const page = await findPage(grant, pageId, tx);
      await withTransaction(async (joined) => {
        // A screen resized is drawn again at its new viewport; its last image is never stretched.
        if (resized.length > 0) {
          // One priority a drawing, as a part's burst: the n-th waits behind n.
          const owed = page ? await drawingsOwed(grant, page.boardId, resized, joined) : 0;
          await enqueue(
            drawScreenImageJob,
            grant,
            resized.map((screenId) => ({ screenId })),
            joined,
            { priorities: resized.map((_, index) => -(owed + index)) },
          );
        }
        if (page) await askPreviews(grant, [page.boardId], joined);
      });
    }
    return { applied, skipped };
  },

  archivedIn(grant, holders, tx) {
    return archivedScreensIn(grant, holders, tx);
  },

  // Both pages are locked by their caller; their screens next, down their rank.
  async sendScreens(grant, boardId, pages, sent, { revision, starts }, tx) {
    await lockScreensOfPage(grant, pages.from, tx);
    for (const one of sent) await sendScreensTo(grant, pages, one, revision, tx);
    if (starts) await startAt(grant, starts, tx);
    await withTransaction((joined) => askPreviews(grant, [boardId], joined));
  },

  // The page is locked by the batch, as `apply`'s; the screens keep their places, so nothing is drawn again.
  async releaseScreens(grant, pageId, holderId, toParentId, revision, tx) {
    await reparentScreensOf(grant, pageId, holderId, toParentId, revision, tx);
  },

  placeStamps: screenStampsOf,

  async placeOf(grant, boardId, screenId) {
    const row = await findShownScreen(grant, boardId, screenId);
    return row && { pageId: row.pageId, parentId: row.parentNodeId };
  },

  async play(grant, pageId, publicationId) {
    const [rows, tokens] = await Promise.all([
      screensOfPages(grant, [pageId]),
      tokensOf(grant, [pageId]),
    ]);
    const { organizationId } = grant;
    const token = publicationId
      ? publicationToken({ organizationId, publicationId })
      : tokens.get(pageId);
    return token
      ? rows.map((row) => ({ parentId: row.parentNodeId, screen: toPlay(token, row) }))
      : [];
  },

  async prototype(grant, pageId) {
    const rows = await screensOfPages(grant, [pageId]);
    const boardId = rows[0]?.boardId;
    if (!boardId) return { startId: null, links: [], broken: [], states: [] };
    return prototypeOf(
      rows,
      await loadsOfParts(grant, [boardId]),
      async (paths) =>
        new Set((await screensOfBoard(grant, boardId, undefined, paths)).map(({ path }) => path)),
    );
  },

  async fileUrls(grant, boardId, fileKeys) {
    const board = await findBoard(grant, boardId);
    if (!board) return new Map();
    const token = tokenOf(grant, board);
    return new Map(
      (await boardFilesByKey(grant, boardId, fileKeys)).map((file) => [
        file.fileKey as string,
        boardFileUrl(token, `files/${file.id}`),
      ]),
    );
  },

  filesSeal: filesSealOf,
  claimImage,
  settleImages: settleBoardFiles,
};

/** Filled into `boards`' figures: the screens each board shows (PRJ-08). */
export const boardScreens: BoardFigure = (grant, boardIds) => countScreensOfBoards(grant, boardIds);

/** Filled into `boards`' figures: each board's preview, signed (PRJ-08). */
export const boardPreviews: BoardPreviews = async (grant, boards) => {
  const byId = new Map(boards.map((board) => [board.id, board]));
  const urls = new Map<string, string>();
  for (const preview of await previewsOf(grant, [...byId.keys()])) {
    const board = byId.get(preview.boardId);
    if (!board) continue;
    urls.set(
      preview.boardId,
      boardFileUrl(tokenOf(grant, board), `preview.png?v=${preview.drawnAt.getTime()}`),
    );
  }
  return urls;
};

/** Filled into `boards`' figures: the screens each board was last written in, signed (PRJ-08). */
export const boardCovers: BoardCovers = async (grant, boards) => {
  const byId = new Map(boards.map((board) => [board.id, board]));
  const covers: Awaited<ReturnType<BoardCovers>> = new Map();
  for (const row of await coversOf(grant, [...byId.keys()])) {
    const board = byId.get(row.boardId);
    const url = board && toImage(tokenOf(grant, board), row).small;
    if (url)
      covers.set(row.boardId, [...(covers.get(row.boardId) ?? []), { url, w: row.w, h: row.h }]);
  }
  return covers;
};
