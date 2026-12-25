import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { eachOf } from "../../../common/each-of";
import { enqueue } from "../../../db/jobs";
import { type Tx, withTransaction } from "../../../db/tenant";
import { recordAudits } from "../../audit";
import type { Caller } from "../../auth";
import {
  boardGone,
  bumpPage,
  holdBoard,
  livePagesOf,
  lockPage,
  pageGone,
  shownNodesOf,
  touchBoard,
} from "../../boards";
import { announce } from "../../realtime";
import { absentFonts } from "../font-mirror";
import { fontsNamed, loadsIn, showing, shownBy, warningsOf } from "../html";
import { fileIdsOf, idsOf } from "../ids";
import { drawScreenImageJob } from "../jobs";
import { partsOf } from "../parts";
import {
  type AssetRow,
  assetsOfProject,
  drawingsOwed,
  findScreenAt,
  findVariables,
  insertFileRef,
  insertPart,
  insertScreen,
  lockPartAt,
  lockScreensOfBoard,
  partsOfBoard,
  placesIn,
  rewritePart,
  rewriteScreen,
  type ScreenRow,
  screensOfBoard,
  setFileRef,
  touchScreens,
  upsertAsset,
  upsertVariables,
} from "../queries";
import { relayPage } from "../relay";
import { spendPlaced, spendSent } from "./budget";
import {
  assertRoomFor,
  assertWithinBounds,
  boundedText,
  copyStored,
  fileChanged,
  requireProject,
  requireScreenWriter,
  STORES,
  storeFile,
  tellFolders,
} from "./common";
import { holdBoardsOf, redrawShowing } from "./loads";
import { nextPlace } from "./screens";
import type { Sources } from "./sources";

/** A file as it stands once rewritten. */
interface Rewritten {
  path: string;
  sha256: string;
}

/** A screen written for the first time, placed where its page has room. */
export interface NewScreen {
  title: string;
  /** The board's first by default. */
  pageId?: string | undefined;
  w: number;
  h: number;
}

/**
 * Several files of a board rewritten as one change, all of them or none: each file read to make it
 * must stand as it was read, under the board's lock, so what someone else wrote since is never
 * written over. A sheet given only gains tokens, so nothing else that loads it looks otherwise.
 * A part among the rewrites that was not read is a new one, and so is a screen `placed` names:
 * nothing may stand at its path. `record` runs in the same transaction. A file put back as it was
 * still goes by the SHA-256s it went by (`same`).
 */
export async function storeRewrites<T>(
  caller: Caller,
  read: Pick<Sources, "board" | "files" | "sheet">,
  rewrites: ReadonlyMap<string, string>,
  {
    sheet,
    alone,
    same,
    placed = new Map(),
    images = [],
  }: {
    sheet?: string | undefined;
    alone: boolean;
    same?: ReadonlyMap<string, readonly string[]>;
    placed?: ReadonlyMap<string, NewScreen>;
    /** Images of another project of the organization, which this one is given a copy of. */
    images?: readonly AssetRow[];
  },
  record: (written: readonly Rewritten[], tx: Tx) => Promise<T>,
): Promise<T> {
  const { grant } = caller;
  const { board, linkId } = await requireScreenWriter(caller, read.board.id, true);
  const shared = sheet !== undefined || images.length > 0;
  if (shared) await requireProject(caller, board.projectId, "edit");
  const assets = new Set((await assetsOfProject(grant, board.projectId)).map((row) => row.name));
  const hasSheet = sheet !== undefined || read.sheet !== null;
  const sent = [...rewrites.values(), ...(sheet === undefined ? [] : [sheet])];
  const bytes = sent.reduce((sum, text) => sum + Buffer.byteLength(text), 0);
  const replaced = [...rewrites.keys()].map((path) => read.files.get(path)?.text ?? "");
  const was = [...replaced, ...(sheet === undefined ? [] : [read.sheet?.text ?? ""])];
  const copied = images.reduce((sum, image) => sum + image.sizeBytes, 0);
  await assertRoomFor(
    grant,
    copied + bytes - was.reduce((sum, text) => sum + Buffer.byteLength(text), 0),
    placed.size,
  );
  await spendSent(caller, bytes, sent.length);
  if (images.length > 0) await spendPlaced(grant, copied, images.length);
  const stored = new Map(
    await eachOf(
      [...rewrites],
      STORES,
      async ([path, text]) => [path, await store(path, text)] as const,
    ),
  );
  const newSheet =
    sheet === undefined
      ? null
      : await storeFile(
          grant,
          "screens.variables",
          boundedText(sheet, SCREEN_LIMITS.variablesBytes),
          "text/css",
        );
  const copies = await eachOf(images, STORES, async ({ name, mediaType, fileKey }) => {
    const { key, sha256, bytes } = await copyStored(grant, grant, "screens.asset", fileKey);
    return { name, mediaType, fileKey: key, fileSha256: sha256, sizeBytes: bytes };
  });
  const paths = copies.map(({ name }) => `assets/${name}`);

  const result = await withTransaction(async (tx) => {
    // The sheet and the images are every board's of the project; then the lock ranks (`../tables.ts`).
    const boards = shared ? await holdBoardsOf(grant, board.projectId, tx) : [];
    if (!(await holdBoard(caller, board.id, tx))) throw boardGone();
    const pages = (await livePagesOf(grant, [board.id], tx)).map((page) => page.id);
    for (const id of [...pages].sort()) await lockPage(grant, id, tx);
    await lockScreensOfBoard(grant, board.id, [], tx);
    const shown = await screensOfBoard(grant, board.id, tx);
    const rows = shown.filter((row) => rewrites.has(row.path));
    const parts = await partsOfBoard(grant, board.id, undefined, tx);
    const sheetNow = await findVariables(grant, board.projectId, tx);
    const now = new Map([...shown, ...parts].map((row) => [row.path, row.fileSha256]));
    for (const [path, file] of read.files)
      if (now.get(path) !== file.sha256) throw fileChanged(path);
    const added = [...rewrites.keys()].filter(
      (path) => path.startsWith("parts/") && !read.files.has(path),
    );
    for (const path of added) if (now.has(path)) throw fileChanged(path);
    if (sheetNow?.fileSha256 !== read.sheet?.sha256) throw fileChanged("variables sheet");
    const partsShown = shownBy(parts);
    const shows = (row: ScreenRow, path: string) => partsShown(row.parts).includes(path);
    // A screen that shows a rewritten part since: it was judged by nobody.
    const joined =
      alone &&
      shown.find(
        (row) =>
          !read.files.has(row.path) && partsShown(row.parts).some((path) => rewrites.has(path)),
      );
    if (joined) throw fileChanged(joined.path);

    const sizes = [...rows, ...parts.filter((part) => rewrites.has(part.path))];
    const sentFiles = [...stored.values(), ...(newSheet ? [newSheet] : [])];
    await assertWithinBounds(
      grant,
      sentFiles.reduce((sum, file) => sum + file.bytes, 0) +
        copies.reduce((sum, copy) => sum + copy.sizeBytes, 0) -
        sizes.reduce((sum, row) => sum + row.sizeBytes, 0) -
        (newSheet ? (sheetNow?.sizeBytes ?? 0) : 0),
      placed.size,
      tx,
    );
    const valuesOf = (path: string) => {
      const file = stored.get(path);
      if (!file) throw new Error("A rewritten file is stored first");
      return {
        fileKey: file.key,
        fileSha256: file.sha256,
        sizeBytes: file.bytes,
        loads: file.loads,
        writtenByAgentLinkId: linkId,
      };
    };
    for (const row of rows) {
      const {
        warnings,
        parts: included,
        ids,
      } = stored.get(row.path) ?? { warnings: [], parts: [], ids: [] };
      const values = valuesOf(row.path);
      const fileIds = fileIdsOf(values.fileSha256, ids, same?.get(row.path) ?? []);
      await rewriteScreen(grant, row.id, { ...values, warnings, parts: included, fileIds }, tx);
      const { fileKey, sizeBytes } = values;
      await setFileRef(grant, { fileKey, sizeBytes, screenId: row.id }, tx);
    }
    const rewrittenParts = parts.filter((part) => rewrites.has(part.path));
    for (const { path } of rewrittenParts) {
      const held = await lockPartAt(grant, board.id, path, tx);
      if (!held || held.fileSha256 !== read.files.get(path)?.sha256) throw fileChanged(path);
      await rewritePart(grant, held.id, valuesOf(path), tx);
    }
    for (const path of added) {
      const archived = await lockPartAt(grant, board.id, path, tx);
      if (archived) await rewritePart(grant, archived.id, valuesOf(path), tx);
      else await insertPart(grant, { boardId: board.id, path, ...valuesOf(path) }, tx);
    }
    const made: ScreenRow[] = [];
    for (const [path, screen] of placed) {
      const pageId = screen.pageId ?? pages[0];
      if (!pageId || !pages.includes(pageId)) throw pageGone();
      if (await findScreenAt(grant, board.id, path, tx)) throw fileChanged(path);
      made.push(await insertPlaced(path, { ...screen, pageId }, tx));
    }
    if (newSheet) {
      const written = await upsertVariables(
        grant,
        {
          projectId: board.projectId,
          fileKey: newSheet.key,
          fileSha256: newSheet.sha256,
          sizeBytes: newSheet.bytes,
          loads: loadsIn(sheet ?? "", newSheet.sha256),
          writtenByAgentLinkId: linkId,
        },
        tx,
        read.sheet ? { base: read.sheet.sha256 } : { over: "none" },
      );
      if (!written) throw fileChanged("variables sheet");
    }
    for (const [index, copy] of copies.entries()) {
      const values = { projectId: board.projectId, ...copy };
      // One named so since: whose write it was is not written over.
      if (!(await upsertAsset(grant, values, false, tx))) throw fileChanged(paths[index] ?? "");
    }
    if (copies.length > 0) await redrawShowing(grant, board.projectId, boards, paths, tx);
    const own = new Set([...rows, ...made].map((row) => row.id));
    const changed = [...rewrittenParts.map((part) => part.path), ...added];
    const around = new Set(showing(changed, parts));
    const others = shown
      .filter((row) => !own.has(row.id) && row.parts.some((path) => around.has(path)))
      .map((row) => row.id);
    await touchScreens(grant, others, tx);
    for (const id of new Set(rows.map((row) => row.pageId))) await bumpPage(grant, id, tx);
    await touchBoard(grant, board.id, caller.agent === undefined, tx);
    const ids = [...own, ...others];
    const owed = await drawingsOwed(grant, board.id, ids, tx);
    await enqueue(
      drawScreenImageJob,
      grant,
      ids.map((screenId) => ({ screenId })),
      tx,
      { priorities: ids.map((_, index) => -(owed + index)) },
    );
    const by = { grant, actor: caller.actor };
    await recordAudits(
      [
        ...[...rows, ...made].map((row) => ({
          ...by,
          action: "screen.written" as const,
          targetType: "screen" as const,
          targetId: row.id,
          boards: [board],
          metadata: {
            path: row.path,
            created: placed.has(row.path),
            bytes: valuesOf(row.path).sizeBytes,
          },
        })),
        ...changed.map((path) => ({
          ...by,
          action: "part.written" as const,
          targetType: "part" as const,
          targetId: board.id,
          boards: [board],
          metadata: { path, usedBy: shown.filter((row) => shows(row, path)).length },
        })),
        ...copies.map(({ sizeBytes }, index) => ({
          ...by,
          action: "asset.written" as const,
          targetType: "asset" as const,
          targetId: board.projectId,
          boards,
          metadata: { path: paths[index] ?? "", bytes: sizeBytes },
        })),
        ...(newSheet
          ? [
              {
                ...by,
                action: "variables.written" as const,
                targetType: "variables" as const,
                targetId: board.projectId,
                boards,
                metadata: { bytes: newSheet.bytes },
              },
            ]
          : []),
      ],
      tx,
    );
    announce(
      others.map((id) => ({ grant, action: "screen.changed", targetId: id, boards: [board] })),
    );
    return record(
      [...stored].map(([path, file]) => ({ path, sha256: file.sha256 })),
      tx,
    );

    async function insertPlaced(
      path: string,
      { title, pageId, w, h }: Required<NewScreen>,
      tx: Tx,
    ) {
      const values = valuesOf(path);
      const { warnings = [], parts = [], ids = [] } = stored.get(path) ?? {};
      const at = nextPlace(
        null,
        await placesIn(grant, pageId, null, tx),
        await shownNodesOf(grant, [pageId], tx),
      );
      const row = await insertScreen(
        grant,
        {
          boardId: board.id,
          pageId,
          parentNodeId: null,
          title,
          path,
          ...values,
          warnings,
          parts,
          fileIds: fileIdsOf(values.fileSha256, ids, []),
          ...at,
          w,
          h,
          frameH: h,
          placeChangedIn: await bumpPage(grant, pageId, tx),
        },
        tx,
      );
      const { fileKey, sizeBytes } = values;
      await insertFileRef(grant, { fileKey, sizeBytes, screenId: row.id }, tx);
      await relayPage(grant, pageId, { id: row.id, from: 0, h }, tx);
      return row;
    }
  });
  for (const [path, { sha256 }] of stored) {
    const subject = path.startsWith("parts/") ? "part" : "screen";
    await tellFolders(grant, { boardId: board.id }, { subject, path, sha256 });
  }
  for (const [index, { fileSha256 }] of copies.entries())
    await tellFolders(
      grant,
      { projectId: board.projectId },
      { subject: "asset", path: paths[index] ?? "", sha256: fileSha256 },
    );
  if (newSheet)
    await tellFolders(
      grant,
      { projectId: board.projectId },
      { subject: "variables", path: "variables.css", sha256: newSheet.sha256 },
    );
  return result;

  async function store(path: string, text: string) {
    const part = path.startsWith("parts/");
    const bytes = boundedText(text, part ? SCREEN_LIMITS.partBytes : SCREEN_LIMITS.htmlBytes);
    const file = await storeFile(grant, "screens.file", bytes, "text/html");
    return {
      ...file,
      loads: loadsIn(text, file.sha256),
      parts: partsOf(text),
      ids: part ? [] : idsOf(text),
      warnings: part ? [] : warningsOf(text, assets, hasSheet, await absentFonts(fontsNamed(text))),
    };
  }
}
