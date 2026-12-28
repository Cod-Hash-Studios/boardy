import { BOARD_LAYOUT } from "@app/types/modules/boards/layout";
import type {
  ImageDTO,
  ScreenDTO,
  ScreenEditedDTO,
  ScreenFileDTO,
  ScreenTreeDTO,
} from "@app/types/modules/screens/dto";
import type {
  ChangeElementsInput,
  ImageQuery,
  PutScreenInput,
  TakeBackInput,
  UpdateScreenInput,
} from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { AppError } from "../../../common/errors";
import { log } from "../../../common/logger";
import { checkRevision, type IfMatch } from "../../../common/revision";
import { enqueue } from "../../../db/jobs";
import { type Grant, withTransaction } from "../../../db/tenant";
import { archiveSubject } from "../../archives";
import { recordAudit } from "../../audit";
import type { Caller } from "../../auth";
import {
  boardGone,
  bumpPage,
  holdBoard,
  livePagesOf,
  lockPage,
  pageGone,
  requireBoard,
  shownNodesOf,
  touchBoard,
} from "../../boards";
import { boardFileUrl, sealsTakeBack, takeBackSeal } from "../addresses";
import { changedElement } from "../changed";
import { applyEdits, markElements, takeBack } from "../edits";
import { absentFonts } from "../font-mirror";
import { fontsNamed, loadsIn, shownBy, warningsOf } from "../html";
import { fileIdsOf, heldIds, keepIds, namesVersion, sameVersions } from "../ids";
import { askPreviews, drawFirst, drawScreenImageJob } from "../jobs";
import { failureOf, imageFile, imageScale, imageStale, imageTypeOf, toScreen } from "../mappers";
import { includesWithin, PAGE_BOUNDS, partsOf, passesBounds, readParts } from "../parts";
import {
  assetsOfProject,
  changeScreenRow,
  clearStart,
  drawingsOwed,
  findScreen,
  findScreenAt,
  findVariables,
  insertScreen,
  lockScreen,
  lockScreenAt,
  lockScreensOfPage,
  partsOfBoard,
  placesIn,
  rewriteScreen,
  type ScreenRow,
  setFileRef,
  setScreenArchived,
  staleDrawings,
  type Writing,
} from "../queries";
import { holdPlaced, relayPage } from "../relay";
import { treeOf } from "../tree";
import { spendSent } from "./budget";
import {
  assertRoomFor,
  assertWithinBounds,
  boundedText,
  FileTaken,
  fileChanged,
  onceDrawn,
  readHtml,
  requireScreenWriter,
  screenGone,
  storeFile,
  tellFolders,
  tokenOf,
} from "./common";

/** The screens a row holds before the next row starts. */
const ROW_SCREENS = 6;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where a screen written with no place lands (`BOARD_LAYOUT`): after the last screen of its zone,
 * section or page, in rows of six, below its holder's title band and the name band above each
 * screen; the first of a page with no screen of its own below what the page holds.
 */
export function nextPlace(
  holder: (Box & { kind: "zone" | "section" }) | null,
  siblings: readonly Box[],
  others: readonly Box[],
): { x: number; y: number } {
  const L = BOARD_LAYOUT;
  const origin = holder
    ? holder.kind === "zone"
      ? { x: holder.x + L.zonePadding, y: holder.y + L.zonePadding + L.nameBand }
      : { x: holder.x + L.sectionPadding, y: holder.y + L.titleBand + L.nameBand }
    : others.length === 0
      ? { x: 0, y: L.nameBand }
      : {
          x: Math.min(...others.map((box) => box.x)),
          y: Math.max(...others.map((box) => box.y + box.h)) + L.zoneGap + L.nameBand,
        };
  if (siblings.length === 0) return origin;
  const top = Math.max(...siblings.map((box) => box.y));
  const row = siblings.filter((box) => box.y === top);
  if (row.length < ROW_SCREENS)
    return { x: Math.max(...row.map((box) => box.x + box.w)) + L.screenGap, y: top };
  return {
    x: origin.x,
    y: top + Math.max(...row.map((box) => box.h)) + L.rowGap + L.nameBand,
  };
}

/** `home.html` gives `home`. */
function titleOf(path: string): string {
  return path.slice(0, -".html".length);
}

/** The parts a screen shows that its board does not hold. */
async function missingPartsOf(
  grant: Grant,
  boardId: string,
  wanted: readonly string[],
): Promise<string[]> {
  if (wanted.length === 0) return [];
  const parts = await partsOfBoard(grant, boardId);
  const held = new Set(parts.map((part) => part.path));
  return shownBy(parts)(wanted).filter((path) => !held.has(path));
}

/** Refuses a page its parts would make larger than its origin serves (`resolveParts`), as the board holds them now. */
async function assertIncludes(grant: Grant, boardId: string, html: string): Promise<void> {
  const refuse = () =>
    new AppError(
      `A screen includes at most ${PAGE_BOUNDS.includes} parts, each time counted, and ${PAGE_BOUNDS.bytes / 1_000_000} MB with them: include fewer, or make them smaller`,
      "FILE_TOO_LARGE",
    );
  // Their number first: no read names a hundred thousand paths.
  if (includesWithin(html, () => 0).past) throw refuse();
  const named = partsOf(html);
  const parts = await partsOfBoard(grant, boardId, named);
  const sizes = new Map(parts.map((part) => [part.path, part.sizeBytes]));
  if (includesWithin(html, (path) => sizes.get(path) ?? 0).past) throw refuse();
  // What the parts' own files use is known by reading them, and most use nothing.
  if (shownBy(parts)(named).length === named.length) return;
  const texts = await readParts(
    html,
    (paths) => partsOfBoard(grant, boardId, paths),
    (part) => readHtml(grant, part.fileKey),
  );
  if (passesBounds(html, texts)) throw refuse();
}

/** The deepest zone or section whose frame holds the point, the smallest on a tie; `null` for the page. */
function holderUnder(
  nodes: readonly { id: string; kind: string; x: number; y: number; w: number; h: number }[],
  x: number,
  y: number,
): string | null {
  let found: (typeof nodes)[number] | null = null;
  for (const node of nodes) {
    if (node.kind === "object") continue;
    if (x < node.x || x >= node.x + node.w || y < node.y || y >= node.y + node.h) continue;
    // A section lies inside what holds it: the smaller frame is the deeper one.
    if (!found || node.w * node.h < found.w * found.h) found = node;
  }
  return found?.id ?? null;
}

/**
 * The file a screen's row names, for the ids a write over it may drop. One the store does not give
 * is written over as one with no ids: a lost file must not keep its screen from being written.
 */
async function fileWithIds(grant: Grant, row: ScreenRow | null): Promise<string | null> {
  return !row || heldIds(row)?.length === 0 ? null : fileOf(grant, row);
}

async function fileOf(grant: Grant, row: ScreenRow): Promise<string | null> {
  try {
    return await readHtml(grant, row.fileKey);
  } catch (error) {
    log.warn("a screen's file was not read, the ids a write drops are not given back", { error });
    return null;
  }
}

export async function screenDTO(
  grant: Grant,
  row: ScreenRow,
  board: { id: string; projectId: string },
): Promise<ScreenDTO> {
  return toScreen(tokenOf(grant, board), row, await missingPartsOf(grant, board.id, row.parts));
}

/**
 * BRD-07: a screen written whole, created at its path or changed. Its file is stored first, then
 * its row in one transaction with its audit entry, its image's job and its board's preview's. What
 * its origin will refuse to load is kept, and answered in `warnings`.
 */
export async function putScreen(
  caller: Caller,
  boardId: string,
  path: string,
  input: PutScreenInput,
  how: {
    /** BRD-50: a change made by hand. Whoever may change the board writes it, a person as an agent. */
    byHand?: boolean;
    over?: Writing["over"];
  } = {},
): Promise<ScreenDTO> {
  const { grant } = caller;
  const { board, linkId } = await requireScreenWriter(caller, boardId, how.byHand);
  const sent = boundedText(input.html, SCREEN_LIMITS.htmlBytes);
  await assertIncludes(grant, boardId, input.html);
  const [assetRows, sheet, seen] = await Promise.all([
    assetsOfProject(grant, board.projectId),
    findVariables(grant, board.projectId),
    findScreenAt(grant, boardId, path),
  ]);
  await assertRoomFor(grant, sent.byteLength - (seen?.sizeBytes ?? 0), seen ? 0 : 1);
  await spendSent(caller, sent.byteLength);
  const held = await fileWithIds(grant, seen);
  const { html, ids } = keepIds(held, input.html);
  // What an agent changed of it, which the boards open on it go to (BRD-74).
  const before = caller.agent && seen ? (held ?? (await fileOf(grant, seen))) : null;
  const at = before === null ? null : changedElement(before, html);
  const sentSha256 = new Bun.CryptoHasher("sha256").update(sent).digest("hex");
  const assets = new Set(assetRows.map((row) => row.name));
  const warnings = warningsOf(html, assets, sheet !== null, await absentFonts(fontsNamed(html)));
  const stored = await storeFile(
    grant,
    "screens.file",
    new TextEncoder().encode(html),
    "text/html",
  );
  const file = {
    fileKey: stored.key,
    fileSha256: stored.sha256,
    sizeBytes: stored.bytes,
    warnings,
    parts: partsOf(html),
    loads: loadsIn(html, stored.sha256),
    writtenByAgentLinkId: linkId,
  };
  const row = await withTransaction(async (tx) => {
    // The board, then the page, then the screen: the lock ranks (`./tables.ts`).
    if (!(await holdBoard(caller, boardId, tx))) throw boardGone();
    const found = await findScreenAt(grant, boardId, path, tx);
    let written: ScreenRow;
    let created: number | null = null;
    let existing: ScreenRow | null = null;
    if (found) {
      await lockPage(grant, found.pageId, tx);
      existing = await lockScreenAt(grant, boardId, path, tx);
    }
    // Checked under the screen's lock: another write since is refused 412, never overwritten.
    if (input.base !== undefined && !(existing && namesVersion(existing, input.base)))
      throw fileChanged("screen");
    if (existing && how.over === "none") throw new FileTaken();
    // Written since the file above was read, with an id this write would drop unseen.
    if (existing && existing.fileSha256 !== seen?.fileSha256) {
      const kept = new Set(ids);
      if (heldIds(existing)?.some((id) => !kept.has(id)) ?? true) throw fileChanged("screen");
    }
    const same = existing?.fileSha256 === stored.sha256 ? sameVersions(existing) : [];
    const fileIds = fileIdsOf(
      stored.sha256,
      ids,
      sentSha256 === stored.sha256 || same.includes(sentSha256) ? same : [...same, sentSha256],
    );
    if (existing) {
      await assertWithinBounds(grant, stored.bytes - existing.sizeBytes, 0, tx);
      written = await rewriteScreen(
        grant,
        existing.id,
        { ...file, fileIds, ...(input.title ? { title: input.title } : {}) },
        tx,
      );
    } else {
      const pages = await livePagesOf(grant, [boardId], tx);
      const page = input.pageId ? pages.find((one) => one.id === input.pageId) : pages[0];
      if (!page || !(await lockPage(grant, page.id, tx))) throw pageGone();
      const parentId = input.parentId ?? null;
      const nodes = await shownNodesOf(grant, [page.id], tx);
      const holder = nodes.find((node) => node.id === parentId);
      if (parentId && (!holder || holder.kind === "object"))
        throw new AppError(
          "A screen sits in a live zone or section of its page",
          "SCREEN_PARENT_INVALID",
        );
      await assertWithinBounds(grant, stored.bytes, 1, tx);
      // The frame given is the floor; its drawing measures its content's height.
      const size = { w: input.w ?? SCREEN_LIMITS.defaultW, h: input.h ?? SCREEN_LIMITS.defaultH };
      // Placed by its coordinates with no holder named, it is held by the deepest zone or section
      // under its centre, as one dropped there by hand is: what holds it then carries it along.
      const landedIn =
        parentId === null && input.x !== undefined && input.y !== undefined
          ? holderUnder(nodes, input.x + size.w / 2, input.y + size.h / 2)
          : null;
      const at =
        input.x !== undefined && input.y !== undefined
          ? { x: input.x, y: input.y }
          : nextPlace(
              holder && holder.kind !== "object" ? { ...holder, kind: holder.kind } : null,
              await placesIn(grant, page.id, parentId, tx),
              parentId ? [] : nodes,
            );
      // Its creation stamps its place with the revision it raises, taken first: another's stale
      // remove of the zone it lands in then sees it.
      created = await bumpPage(grant, page.id, tx);
      written = await insertScreen(
        grant,
        {
          boardId,
          pageId: page.id,
          parentNodeId: parentId ?? landedIn,
          title: input.title ?? titleOf(path),
          path,
          ...file,
          fileIds,
          x: input.x ?? at.x,
          y: input.y ?? at.y,
          w: size.w,
          h: size.h,
          frameH: size.h,
          placeChangedIn: created,
        },
        tx,
      );
      // Placed where the page had room, past its section's bottom or over what lies below it:
      // the page makes room. Placed by its writer's own coordinates, it stands exactly there and
      // nothing else moves: who gives a place answers for it, as one bringing a layout in does.
      if (input.x === undefined || input.y === undefined)
        await relayPage(grant, page.id, { id: written.id, from: 0, h: written.h }, tx);
      else
        await holdPlaced(
          grant,
          page.id,
          { parentNodeId: parentId ?? landedIn, y: written.y, h: written.h },
          tx,
        );
    }
    await setFileRef(
      grant,
      { fileKey: stored.key, screenId: written.id, sizeBytes: stored.bytes },
      tx,
    );
    // Others hold the page at its revision: one past it shows them the screen (a creation took it).
    if (created === null) await bumpPage(grant, written.pageId, tx);
    // A person's retouch (BRD-50) dates the change `versions` keeps before the next pass; an agent's
    // write moves the card's last change alone.
    await touchBoard(grant, boardId, !caller.agent, tx);
    // A board's burst waits behind a lone write elsewhere: one owed drawing, one step lower.
    await enqueue(drawScreenImageJob, grant, [{ screenId: written.id }], tx, {
      priority: -(await drawingsOwed(grant, boardId, [written.id], tx)),
    });
    await recordAudit(
      {
        grant,
        action: "screen.written",
        actor: caller.actor,
        targetType: "screen",
        targetId: written.id,
        boards: [board],
        metadata: { path, created: existing === null, bytes: stored.bytes },
      },
      tx,
    );
    return written;
  });
  // As it was sent: the folder it came from holds that version, where another reads the one stored.
  await tellFolders(
    grant,
    { boardId },
    {
      subject: "screen",
      path,
      sha256: sentSha256,
      ...(caller.agent ? { written: { screenId: row.id, sha256: stored.sha256, at } } : {}),
    },
  );
  return screenDTO(grant, row, board);
}

/**
 * BRD-50: a screen's elements changed by hand on the board, applied to its file as it was read
 * (`input.sha256`) and written as a whole write is, its history and its picture's job with it.
 */
export async function editScreen(
  caller: Caller,
  boardId: string,
  path: string,
  input: ChangeElementsInput,
): Promise<ScreenEditedDTO> {
  const { row, html } = await fileAt(caller, boardId, path);
  if (!namesVersion(row, input.sha256)) throw fileChanged("screen");
  return rewriteByHand(caller, { boardId, path }, row, html, applyEdits(html, input.edits));
}

/**
 * BRD-59: a change by hand taken back, on the very file it left: its places are counted in
 * characters, which an id written since moves.
 */
export async function takeBackEdit(
  caller: Caller,
  boardId: string,
  path: string,
  input: TakeBackInput,
): Promise<ScreenEditedDTO> {
  const { row, html } = await fileAt(caller, boardId, path);
  if (!sealsTakeBack({ boardId, path }, input))
    throw new AppError("No change of this screen is taken back so", "VALIDATION_ERROR");
  if (row.fileSha256 !== input.sha256) throw fileChanged("screen");
  const before = html.slice(0, input.start) + input.text + html.slice(input.end);
  return rewriteByHand(caller, { boardId, path }, row, html, before);
}

async function rewriteByHand(
  caller: Caller,
  screen: { boardId: string; path: string },
  row: ScreenRow,
  was: string,
  html: string,
): Promise<ScreenEditedDTO> {
  // As it will be stored, so what takes it back is counted in the file its reader has.
  const kept = keepIds(was, html).html;
  const written = await putScreen(
    caller,
    screen.boardId,
    screen.path,
    { html: kept, base: row.fileSha256 },
    { byHand: true },
  );
  // The file its places are counted in: one given an id meanwhile is stored as another, and refuses it.
  const sha256 = new Bun.CryptoHasher("sha256").update(kept).digest("hex");
  const undo = { sha256, ...takeBack(was, kept) };
  return { ...written, undo: { ...undo, seal: takeBackSeal(screen, undo) } };
}

/** A shown screen of a board the caller may view, and its file. */
async function fileAt(
  caller: Caller,
  boardId: string,
  path: string,
): Promise<{ row: ScreenRow; html: string }> {
  await requireBoard(caller, boardId, "view");
  const row = await findScreenAt(caller.grant, boardId, path);
  if (!row) throw screenGone();
  return { row, html: await readHtml(caller.grant, row.fileKey) };
}

/** The file of a shown screen, as JSON, which no tab of the app's origin runs. */
export async function readScreenFile(
  caller: Caller,
  boardId: string,
  path: string,
  /** Each element marked with its place, for who shows it one by one (BRD-57). */
  places = false,
): Promise<ScreenFileDTO & { revision: number }> {
  const { row, html } = await fileAt(caller, boardId, path);
  return {
    path: row.path,
    sha256: row.fileSha256,
    html: places ? markElements(html) : html,
    revision: row.revision,
  };
}

export async function readScreenTree(
  caller: Caller,
  boardId: string,
  path: string,
  whole = false,
): Promise<ScreenTreeDTO> {
  const { row, html } = await fileAt(caller, boardId, path);
  return { path: row.path, sha256: row.fileSha256, nodes: treeOf(html, whole) };
}

/** A shown screen the caller reaches with `needed` on its board; one they may not reach is none. */
async function requireScreen(caller: Caller, id: string, needed: "view" | "edit") {
  const row = await findScreen(caller.grant, id);
  if (!row || row.archivedAt || row.heldBy) throw screenGone();
  const { board, access } = await requireBoard(caller, row.boardId, needed, screenGone);
  return { row, board, access };
}

export async function getScreen(caller: Caller, id: string): Promise<ScreenDTO> {
  const { row, board, access } = await requireScreen(caller, id, "view");
  // BRD-66: what does not hold in it is told to who may edit alone.
  return screenDTO(caller.grant, access === "edit" ? row : { ...row, drawnFaults: [] }, board);
}

/**
 * BRD-05: a new title, a new path, another page of its board or another height, or the start of its
 * page's prototype (PRO-12), against the revision read; its place on its page is the page's batch. The height is its frame's floor: a content that is
 * taller keeps the height measured, and one no taller is measured again. A path another screen of the board holds is refused; a
 * screen moved to another page leaves its section for the page itself, its place kept.
 */
export async function changeScreen(
  caller: Caller,
  id: string,
  ifMatch: IfMatch,
  input: UpdateScreenInput,
): Promise<ScreenDTO> {
  const { grant } = caller;
  const { board } = await requireScreen(caller, id, "edit");
  await withTransaction(async (tx) => {
    if (!(await holdBoard(caller, board.id, tx))) throw screenGone();
    const seen = await findScreen(grant, id, tx);
    // Its page, then the page it goes to, in the order of their ids: two moves that cross never
    // wait on each other.
    const pageIds = [...new Set([seen?.pageId, input.pageId])].flatMap((one) => (one ? [one] : []));
    for (const pageId of pageIds.sort()) await lockPage(grant, pageId, tx);
    // A new height re-lays what lies below, a new start takes the one before it: the page's screens
    // locked in one order first.
    if (input.h !== undefined || input.starts)
      for (const pageId of pageIds) await lockScreensOfPage(grant, pageId, tx);
    const before = await lockScreen(grant, id, tx);
    if (!before || before.archivedAt || before.heldBy) throw screenGone();
    checkRevision(ifMatch, before.revision);
    const title = input.title ?? before.title;
    const path = input.path ?? before.path;
    const pageId = input.pageId ?? before.pageId;
    const moved = pageId !== before.pageId;
    const frameH = input.h ?? before.frameH;
    const reframed = frameH !== before.frameH;
    // Past its floor, its height is its content's: kept until the drawing measures it again.
    const h = !reframed ? before.h : before.h > before.frameH ? Math.max(frameH, before.h) : frameH;
    const starts = input.starts ?? (before.starts && !moved);
    const restarted = starts !== before.starts || (starts && moved);
    if (title === before.title && path === before.path && !moved && !reframed && !restarted) return;
    if (path !== before.path && (await findScreenAt(grant, board.id, path, tx))) {
      throw new AppError("Another screen of this board has this path", "SCREEN_PATH_TAKEN");
    }
    if (moved) {
      const pages = await livePagesOf(grant, [board.id], tx);
      if (!pages.some((page) => page.id === pageId)) throw pageGone();
    }
    if (restarted && starts) await clearStart(grant, pageId, tx);
    await bumpPage(grant, before.pageId, tx);
    // Its place on the page it lands on is stamped with the revision its arrival raises.
    const landedIn = moved ? await bumpPage(grant, pageId, tx) : undefined;
    await changeScreenRow(
      grant,
      id,
      {
        title,
        path,
        ...(moved ? { pageId, parentNodeId: null, placeChangedIn: landedIn } : {}),
        ...(reframed ? { frameH, h } : {}),
        starts,
      },
      tx,
    );
    if (reframed) {
      if (!moved && h !== before.h) await relayPage(grant, pageId, { id, from: before.h, h }, tx);
      const undrawn = await staleDrawings(grant, [id], tx);
      await enqueue(
        drawScreenImageJob,
        grant,
        undrawn.map((screenId) => ({ screenId })),
        tx,
      );
      await recordAudit(
        {
          grant,
          action: "page.changed",
          actor: caller.actor,
          targetType: "page",
          targetId: pageId,
          boards: [board],
          metadata: { applied: 1, skipped: 0 },
        },
        tx,
      );
    }
    if (restarted)
      await recordAudit(
        {
          grant,
          action: "screen.start_chosen",
          actor: caller.actor,
          targetType: "screen",
          targetId: id,
          boards: [board],
          metadata: { path, starts },
        },
        tx,
      );
    await touchBoard(grant, board.id, !caller.agent, tx);
    const renamed = [
      ...(title === before.title ? [] : [{ from: before.title, to: title }]),
      ...(path === before.path ? [] : [{ from: before.path, to: path }]),
    ];
    for (const metadata of renamed) {
      await recordAudit(
        {
          grant,
          action: "screen.renamed",
          actor: caller.actor,
          targetType: "screen",
          targetId: id,
          boards: [board],
          metadata,
        },
        tx,
      );
    }
  });
  return getScreen(caller, id);
}

/** Into the archives for 30 days (Deletion); it leaves the bounds meanwhile. */
export async function archiveScreen(caller: Caller, id: string): Promise<void> {
  const { grant } = caller;
  const { board } = await requireScreen(caller, id, "edit");
  const path = await withTransaction(async (tx) => {
    if (!(await holdBoard(caller, board.id, tx))) throw screenGone();
    const seen = await findScreen(grant, id, tx);
    if (seen) await lockPage(grant, seen.pageId, tx);
    const row = await lockScreen(grant, id, tx);
    if (!row || row.archivedAt || row.heldBy) throw screenGone();
    await setScreenArchived(grant, id, true, tx);
    await bumpPage(grant, row.pageId, tx);
    await touchBoard(grant, board.id, !caller.agent, tx);
    await archiveSubject(
      grant,
      caller.user.id,
      {
        kind: "screen",
        subjectId: id,
        label: row.title,
        place: { kind: "board", name: board.name },
        holds: null,
        within: { projectId: board.projectId, boardId: board.id, pageId: row.pageId },
      },
      tx,
    );
    await askPreviews(grant, [board.id], tx);
    await recordAudit(
      {
        grant,
        action: "screen.archived",
        actor: caller.actor,
        targetType: "screen",
        targetId: id,
        boards: [board],
        metadata: { title: row.title, path: row.path },
      },
      tx,
    );
    return row.path;
  });
  await tellFolders(grant, { boardId: board.id }, { subject: "screen", path, sha256: null });
}

/**
 * What the agent sees of what it wrote: its image's address once drawn, `drawing` while the write it
 * reads is still drawn (a 200 rather than the plan's 202: an operation answers one status).
 */
export const screenImage = (
  caller: Caller,
  boardId: string,
  path: string,
  query: ImageQuery,
): Promise<ImageDTO> =>
  onceDrawn(caller.grant, query, async (isAwaited) => {
    const { size } = query;
    const { board, access } = await requireBoard(caller, boardId, "view");
    const row = await findScreenAt(caller.grant, boardId, path);
    if (!row) throw screenGone();
    const drawn = !imageStale(row);
    const failure = failureOf(row);
    if (isAwaited && !drawn && failure === null) await drawFirst(caller.grant, [row.id]);
    const key = drawn ? (size === "small" ? row.imageKey : row.imageLargeKey) : null;
    return {
      key,
      waiting: !drawn && failure === null,
      image: {
        status: drawn ? "ready" : "drawing",
        url: key
          ? boardFileUrl(
              tokenOf(caller.grant, board),
              `${imageFile(row, size)}?v=${row.imageDrawnAt?.getTime()}`,
            )
          : null,
        mediaType: key ? imageTypeOf(row) : null,
        width: drawn ? Math.round(row.w * imageScale(size, row.w, row.h, row.viewportSized)) : null,
        drawnAt: drawn ? (row.imageDrawnAt?.toISOString() ?? null) : null,
        warnings: drawn ? row.drawnWarnings : [],
        faults: drawn && access === "edit" ? row.drawnFaults : [],
        owed: [],
        failure,
        failed: [],
      },
    };
  });
