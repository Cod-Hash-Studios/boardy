import { AppError } from "../../../common/errors";
import { enqueue } from "../../../db/jobs";
import type { Executor, Grant, Tx } from "../../../db/tenant";
import {
  type ArchivableKind,
  type ArchiveEntry,
  type ArchiveSubscriber,
  archiveSubject,
  forgetArchived,
} from "../../archives";
import {
  bumpPage,
  findBoard,
  findNode,
  findPage,
  imageKeysOf,
  liveBoardsOf,
  lockBoard,
  lockPage,
  type NodeRow,
  nodesOf,
  touchBoard,
} from "../../boards";
import { projectTarget } from "../../projects";
import type { ObjectKey } from "../../storage";
import { askPreviews, drawScreenImageJob } from "../jobs";
import {
  boardFilesOf,
  deleteHeld,
  deleteScreenRow,
  deleteVariables,
  deleteVersionRefs,
  fileSizes,
  findScreen,
  heldFiles,
  heldOnTakenPaths,
  heldUnder,
  holdFilesUnder,
  holdScreens,
  insertPart,
  insertVersionRefs,
  lockPartAt,
  lockScreenAt,
  lockScreensOfBoard,
  parkScreens,
  partsOfBoard,
  pathsOfBoard,
  releaseHeld,
  releaseHeldFiles,
  restoreScreenRow,
  rewritePart,
  screensOfBoard,
  setScreenArchived,
  setScreenPath,
  type VersionPart,
  type VersionPlace,
} from "../queries";
import { settleBoardFiles } from "./board-files";
import { assertWithinBounds, passedBounds, tellFolders } from "./common";

/** What holds a screen and waits archived: its page, its board, its project, its zone or section. */
async function archivedHolderOf(
  grant: Grant,
  screen: { pageId: string; parentNodeId: string | null },
  tx: Executor,
): Promise<{ heldBy: string } | { gone: true } | null> {
  const page = await findPage(grant, screen.pageId, tx);
  if (!page) return { gone: true };
  if (page.archivedAt) return { heldBy: page.name };
  const board = await findBoard(grant, page.boardId, tx);
  if (!board) return { gone: true };
  if (board.archivedAt) return { heldBy: board.name };
  const project = await projectTarget(grant, board.projectId);
  if (!project) return { gone: true };
  if (project.archived) return { heldBy: project.name };
  for (let at = screen.parentNodeId; at; ) {
    const node = await findNode(grant, at, tx);
    if (!node) break;
    if (node.archivedAt) return { heldBy: node.name };
    at = node.parentId;
  }
  return null;
}

/** Filled into `archives`' `archivableHook`: a screen back where it was, counted again in the bounds. */
export const ARCHIVABLE_SCREEN: ArchivableKind = {
  // Its board's and page's revisions move with it, under their locks, as a write's.
  async hold(grant, entry, tx) {
    const screen = await findScreen(grant, entry.subjectId, tx);
    const page = screen ? await findPage(grant, screen.pageId, tx) : null;
    if (!page) return;
    await lockBoard(grant, page.boardId, tx);
    await lockPage(grant, page.id, tx);
  },
  async restore(grant, entry, tx) {
    const screen = await findScreen(grant, entry.subjectId, tx);
    if (!screen) return { gone: true };
    const held = await archivedHolderOf(grant, screen, tx);
    if (held) return held;
    if (await lockScreenAt(grant, screen.boardId, screen.path, tx)) {
      throw new AppError(
        "A live screen of the board holds its path: rename or delete it first",
        "SCREEN_PATH_TAKEN",
      );
    }
    await assertWithinBounds(grant, screen.sizeBytes, 1, tx);
    // Its page's next revision, taken first, stamps its place: another's stale move of it is set aside.
    const revision = await bumpPage(grant, screen.pageId, tx);
    // Its section removed for good meanwhile, or brought back to another page, by a version's
    // restore: it comes back on the page.
    const adrift =
      screen.parentNodeId !== null &&
      (await findNode(grant, screen.parentNodeId, tx))?.pageId !== screen.pageId;
    await setScreenArchived(grant, screen.id, false, tx, {
      placeChangedIn: revision,
      ...(adrift ? { parentNodeId: null } : {}),
    });
    await touchBoard(grant, screen.boardId, true, tx);
    await tellFolders(
      grant,
      { boardId: screen.boardId },
      { subject: "screen", path: screen.path, sha256: screen.fileSha256 },
    );
    return null;
  },
  async purge(grant, entry, _how, tx) {
    await deleteScreenRow(grant, entry.subjectId, tx);
  },
};

/** Tells each held screen's folder it left (`back` false) or came back, once the work commits. */
async function tellHeld(grant: Grant, subjectId: string, back: boolean, tx: Executor) {
  for (const file of await heldFiles(grant, subjectId, tx))
    await tellFolders(
      grant,
      { boardId: file.boardId },
      { subject: "screen", path: file.path, sha256: back ? file.fileSha256 : null },
    );
}

/**
 * A path another screen took while its own screen waited with what holds it: that one comes back beside
 * it, under the first free name (`home-2.html`), its content its own. Nothing of either is written over.
 */
async function freePaths(grant: Grant, subjectId: string, tx: Executor): Promise<void> {
  const taken = new Map<string, Set<string>>();
  for (const { id, boardId, path } of await heldOnTakenPaths(grant, subjectId, tx)) {
    const paths = taken.get(boardId) ?? (await pathsOfBoard(grant, boardId, tx));
    taken.set(boardId, paths);
    // Room for the number within a path's length (`SCREEN_PATH_PATTERN`).
    const stem = path.slice(0, -".html".length).slice(0, 110);
    let free = path;
    for (let n = 2; paths.has(free); n++) free = `${stem}-${n}.html`;
    paths.add(free);
    await setScreenPath(grant, id, free, tx);
  }
}

/** A zone or a section and every section it holds, at any depth. */
function holdersFrom(nodes: readonly NodeRow[], rootId: string): string[] {
  const inside = new Set([rootId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const node of nodes) {
      if (node.parentId && inside.has(node.parentId) && !inside.has(node.id)) {
        inside.add(node.id);
        grew = true;
      }
    }
  }
  return [...inside];
}

/**
 * What a restore brings back into the bounds: its held screens, to the count. Its files never left the
 * bytes, which count every file the store keeps (`boundsOf`).
 */
async function comingBack(grant: Grant, entry: ArchiveEntry, tx: Executor) {
  const subject = entry.subjectId;
  const coming = await heldUnder(grant, subject, tx);
  const page = entry.kind === "page" ? await findPage(grant, subject, tx) : null;
  return { coming, page };
}

/**
 * What follows a kind: the screens a project, a board, a page, a zone or a section holds leave the
 * board and the bounds with it, come back with it once the bounds allow, and are purged with it. A
 * project's variables sheet goes with its purge.
 */
export const SCREENS_ARCHIVE_SUBSCRIBERS: readonly ArchiveSubscriber[] = [
  {
    kinds: ["project", "board", "page", "zone", "section"],
    async archived(grant, entry, tx) {
      const subject = entry.subjectId;
      switch (entry.kind) {
        case "project": {
          const boardIds = (await liveBoardsOf(grant, [subject], tx)).map((board) => board.id);
          await holdScreens(grant, subject, { boardIds }, tx);
          // Its boards' images and parts, its assets and its sheet leave the bounds with it.
          await holdFilesUnder(grant, subject, { boardIds, projectId: subject }, tx);
          return;
        }
        case "board":
          await holdScreens(grant, subject, { boardId: subject }, tx);
          await holdFilesUnder(grant, subject, { boardIds: [subject] }, tx);
          return;
        case "page": {
          await holdScreens(grant, subject, { pageId: subject }, tx);
          // Its objects' images count no more, unless a live page names them too.
          const page = await findPage(grant, subject, tx);
          if (page) await settleBoardFiles(grant, page.boardId, tx);
          break;
        }
        default: {
          const node = await findNode(grant, subject, tx);
          if (!node) return;
          const nodes = await nodesOf(grant, [node.pageId], tx);
          await holdScreens(grant, subject, { parentNodeIds: holdersFrom(nodes, subject) }, tx);
        }
      }
      // A page's, a zone's or a section's screens leave their folder; a board's or a project's
      // rooms end with their access.
      await tellHeld(grant, subject, false, tx);
    },
    async wouldRestore(grant, entry, tx) {
      const { coming } = await comingBack(grant, entry, tx);
      return (await passedBounds(grant, 0, coming.count, tx)) ? "bounds" : "ok";
    },
    async restored(grant, entry, tx) {
      const subject = entry.subjectId;
      const { coming, page } = await comingBack(grant, entry, tx);
      // A restore that would pass the bounds is refused whole: nothing comes back.
      await assertWithinBounds(grant, 0, coming.count, tx);
      if (coming.count > 0) {
        await freePaths(grant, subject, tx);
        await tellHeld(grant, subject, true, tx);
        await releaseHeld(grant, subject, tx);
      }
      await releaseHeldFiles(grant, subject, tx);
      if (page) await settleBoardFiles(grant, page.boardId, tx);
    },
    async purged(grant, entry, _how, tx) {
      await deleteHeld(grant, entry.subjectId, tx);
      if (entry.kind === "project") await deleteVariables(grant, entry.subjectId, tx);
    },
  },
];

/**
 * A version keeps the files it names while it lives (`versions` calls it as it records one): a file
 * of a screen or a part since rewritten or purged stays in the store until the version releases it.
 */
export async function holdFiles(
  grant: Grant,
  versionId: string,
  fileKeys: readonly ObjectKey[],
  tx: Executor,
): Promise<void> {
  const sizes = await fileSizes(grant, fileKeys, tx);
  await insertVersionRefs(
    grant,
    versionId,
    [...new Set(fileKeys)].flatMap((fileKey) => {
      const size = sizes.get(fileKey);
      return size === undefined ? [] : [{ fileKey, sizeBytes: size }];
    }),
    tx,
  );
}

/**
 * A version keeps, with its screens' files, the images the board's objects name as it is made: one
 * deleted from the page since stays in the store while the version lives, and its restore finds it.
 */
export async function holdBoardImages(
  grant: Grant,
  versionId: string,
  boardId: string,
  tx: Executor,
): Promise<void> {
  const named = await imageKeysOf(grant, boardId, "live", tx);
  if (named.size === 0) return;
  const files = (await boardFilesOf(grant, boardId, tx)).filter((file) => named.has(file.fileKey));
  await insertVersionRefs(
    grant,
    versionId,
    files.map((file) => ({ fileKey: file.fileKey, sizeBytes: file.sizeBytes })),
    tx,
  );
}

/** A version deleted or erased: its files go once nothing else names them. */
export async function releaseFiles(grant: Grant, versionId: string, tx: Executor): Promise<void> {
  await deleteVersionRefs(grant, versionId, tx);
}

/**
 * `versions`' restore of a board's screens (HIS-04), in its transaction, which holds the board and
 * its pages: each screen the version lacks, shown or waiting under a page, a zone or a section the
 * version brings back, goes to the archives with its own entry; each the version holds comes back as
 * it was, leaving the archives; their images are drawn again. The bounds are judged on what comes back
 * that the board does not show now, so a restore past them is refused whole.
 */
export async function restoreBoardScreens(
  grant: Grant,
  deletedByUserId: string,
  board: { id: string; name: string; projectId: string },
  places: readonly VersionPlace[],
  back: {
    /** The pages, the zones and the sections the version holds, live again. */
    holders: readonly string[];
    /** The revision each page took, which stamps its screens' places. */
    stamps: ReadonlyMap<string, number>;
  },
  tx: Tx,
): Promise<void> {
  const kept = new Set(places.map((place) => place.id));
  for (const row of await lockScreensOfBoard(grant, board.id, back.holders, tx)) {
    if (kept.has(row.id)) continue;
    await setScreenArchived(grant, row.id, true, tx);
    // One that waited had left its folder already.
    if (!row.heldBy)
      await tellFolders(
        grant,
        { boardId: board.id },
        { subject: "screen", path: row.path, sha256: null },
      );
    await archiveSubject(
      grant,
      deletedByUserId,
      {
        kind: "screen",
        subjectId: row.id,
        label: row.title,
        place: { kind: "board", name: board.name },
        holds: null,
        within: { projectId: board.projectId, boardId: board.id, pageId: row.pageId },
      },
      tx,
    );
  }
  await restoreFromVersion(grant, board.id, places, back.stamps, tx);
  await forgetArchived(grant, [...kept], tx);
  for (const place of places) {
    await enqueue(drawScreenImageJob, grant, [{ screenId: place.id }], tx);
    // The synced folders are told once the restore commits, as a screen's write tells them.
    await tellFolders(
      grant,
      { boardId: board.id },
      { subject: "screen", path: place.path, sha256: place.sha256 },
    );
  }
  await askPreviews(grant, [board.id], tx);
}

/**
 * `versions`' restore of a board's parts: each one written since is given back as the version holds it,
 * the version the restore made first keeping what it replaces; one made since stays, since a screen may
 * include it. The board's screens are drawn again with them (`restoreBoardScreens`). Someone else's for
 * every link from then on: an agent reads the part again before it writes it.
 */
export async function restoreBoardParts(
  grant: Grant,
  boardId: string,
  parts: readonly VersionPart[],
  tx: Executor,
): Promise<void> {
  const now = new Map((await partsOfBoard(grant, boardId, undefined, tx)).map((p) => [p.path, p]));
  const changed = parts.filter((part) => now.get(part.path)?.fileSha256 !== part.sha256);
  const bytes = changed.reduce(
    (sum, part) => sum + part.sizeBytes - (now.get(part.path)?.sizeBytes ?? 0),
    0,
  );
  await assertWithinBounds(grant, bytes, 0, tx);
  for (const { path, fileKey, sha256, sizeBytes } of changed) {
    const values = {
      fileKey,
      fileSha256: sha256,
      sizeBytes,
      loads: null,
      writtenByAgentLinkId: null,
    };
    const part = await lockPartAt(grant, boardId, path, tx);
    if (part) await rewritePart(grant, part.id, values, tx);
    else await insertPart(grant, { boardId, path, ...values }, tx);
    await tellFolders(grant, { boardId }, { subject: "part", path, sha256 });
  }
}

async function restoreFromVersion(
  grant: Grant,
  boardId: string,
  places: readonly VersionPlace[],
  stamps: ReadonlyMap<string, number>,
  tx: Executor,
): Promise<void> {
  const shown = new Map((await screensOfBoard(grant, boardId, tx)).map((row) => [row.id, row]));
  let screens = 0;
  let bytes = 0;
  for (const place of places) {
    const now = shown.get(place.id);
    if (!now) screens++;
    bytes += place.sizeBytes - (now?.sizeBytes ?? 0);
  }
  await assertWithinBounds(grant, bytes, screens, tx);
  await parkScreens(
    grant,
    places.map((place) => place.id),
    tx,
  );
  for (const place of places)
    await restoreScreenRow(
      grant,
      { ...place, boardId, placeChangedIn: stamps.get(place.pageId) ?? 0 },
      tx,
    );
}
