import type { Access } from "@app/types/modules/access/enums";
import type {
  BoardCardDTO,
  BoardDTO,
  BoardFoundDTO,
  BoardNodeDTO,
  BoardPlayDTO,
  PageDTO,
  PageTabDTO,
  RecentBoardDTO,
} from "@app/types/modules/boards/dto";
import type {
  CreateBoardInput,
  CreatePageInput,
  UpdateBoardInput,
  UpdatePageInput,
} from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { VERSION_LIMITS } from "@app/types/modules/versions/limits";
import { folded } from "@app/utils/folded";
import { MINUTE } from "@app/utils/time";
import { AppError, forbidden, notFound } from "../../common/errors";
import { opensProject } from "../../common/reach";
import { checkRevision, type IfMatch } from "../../common/revision";
import { sealed } from "../../common/seal";
import { type Executor, type Grant, withTransaction } from "../../db/tenant";
import {
  accessOf,
  allows,
  boardAccessesOf,
  boardPeopleOn,
  type NameTargets,
  type TargetState,
} from "../access";
import { type ArchivableKind, archiveSubject, type RestoreRefusal } from "../archives";
import { recordAudit } from "../audit";
import { type Caller, reachOf } from "../auth";
import { liveProjectIds, liveProjectNames, type ProjectFigure, projectTarget } from "../projects";
import { boardFiguresHook, holdBoard, pageContentHook } from "./content";
import { flowsOf } from "./flows";
import {
  type BoardRow,
  boardNamesOf,
  bumpPage,
  containersOf,
  countLiveBoards,
  deleteBoardRow,
  deleteNodeRow,
  deletePageRow,
  findBoard,
  findNode,
  findPage,
  insertBoard,
  insertPage,
  liveBoardsOf,
  livePagesOf,
  lockBoard,
  lockPage,
  type NodeRow,
  nodePagesOf,
  nodesOf,
  type PageRow,
  type PreviewNodeRow,
  pageBoardsOf,
  previewNodesOf,
  setBoardArchived,
  setNodeArchived,
  setPageArchived,
  setPagePosition,
  shiftPagesFrom,
  stampNode,
  touchBoard,
  updateBoardRow,
  updatePageRow,
} from "./queries";

export const boardGone = () => notFound("No such board", "BOARD_NOT_FOUND");
export const pageGone = () => notFound("No such page", "PAGE_NOT_FOUND");
const projectGone = () => notFound("No such project", "PROJECT_NOT_FOUND");

const FIRST_PAGE = "Page 1";

/**
 * The board's access for the caller, its row live: a board they may not reach answers as none, and
 * what they asked of it by its own id as `gone`, never as a board they could name (0013).
 */
export async function requireBoard(
  caller: Caller,
  id: string,
  needed: Access,
  gone = boardGone,
): Promise<{ board: BoardRow; access: Access }> {
  const board = await findBoard(caller.grant, id);
  if (!board || board.archivedAt) throw gone();
  const access = await accessOf(caller.grant, reachOf(caller), { kind: "board", id });
  if (access === null) throw gone();
  if (!allows(access, needed)) throw forbidden("Your access does not allow this");
  return { board, access };
}

/** A live page of a board the caller may reach with `needed`; one they may not answers as none. */
export async function requirePage(
  caller: Caller,
  id: string,
  needed: Access,
  gone = pageGone,
): Promise<{ page: PageRow; board: BoardRow; access: Access }> {
  const page = await findPage(caller.grant, id);
  if (!page || page.archivedAt) throw gone();
  return { page, ...(await requireBoard(caller, page.boardId, needed, gone)) };
}

/**
 * The nodes a page shows: its live ones, less what an archived zone or section holds, which waits with
 * it in the archives.
 */
export function visibleNodes<Row extends Pick<NodeRow, "id" | "parentId" | "archivedAt">>(
  rows: readonly Row[],
): Row[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const hidden = (row: Row): boolean => {
    for (let at: Row | undefined = row; at; at = at.parentId ? byId.get(at.parentId) : undefined) {
      if (at.archivedAt) return true;
    }
    return false;
  };
  return rows.filter((row) => !hidden(row));
}

function toNodeDTO(row: NodeRow): BoardNodeDTO {
  return {
    id: row.id,
    kind: row.kind,
    parentId: row.parentId,
    depth: row.depth,
    name: row.name,
    x: row.x,
    y: row.y,
    w: row.w,
    h: row.h,
    object: row.object,
    ...row.held,
    color: row.color,
    revision: row.revision,
  };
}

export function toTab(row: PageRow): PageTabDTO {
  return { id: row.id, name: row.name, position: row.position, revision: row.revision };
}

/** A page for who may only look: what does not hold in its screens is told to who may have it changed (BRD-66). */
export const lookedAt = (page: PageDTO): PageDTO => ({
  ...page,
  screens: page.screens.map((screen) => ({ ...screen, faults: [] })),
});

/** A page as who may edit it reads it; for any other reader, `lookedAt()`. */
export async function pageDTO(grant: Grant, page: PageRow, tx?: Executor): Promise<PageDTO> {
  const [nodes, content] = await Promise.all([
    nodesOf(grant, [page.id], tx),
    pageContentHook.get().read(grant, [page.id], tx),
  ]);
  const held = content.get(page.id);
  const shown = visibleNodes(nodes).map(toNodeDTO);
  const keys = shown.flatMap((node) =>
    node.object?.kind === "image"
      ? node.object.video
        ? [node.object.fileKey, node.object.video.fileKey]
        : [node.object.fileKey]
      : [],
  );
  // BRD-06: an image's address is signed on each read, never stored.
  const urls =
    keys.length > 0 ? await pageContentHook.get().fileUrls(grant, page.boardId, keys) : null;
  return {
    id: page.id,
    boardId: page.boardId,
    name: page.name,
    position: page.position,
    nodes: urls
      ? shown.map((node) =>
          node.object?.kind === "image"
            ? {
                ...node,
                object: {
                  ...node.object,
                  url: urls.get(node.object.fileKey) ?? "",
                  ...(node.object.video
                    ? {
                        video: {
                          fileKey: node.object.video.fileKey,
                          url: urls.get(node.object.video.fileKey) ?? "",
                        },
                      }
                    : {}),
                },
              }
            : node,
        )
      : shown,
    screens: held?.screens ?? [],
    far: held?.far ?? null,
    revision: page.revision,
  };
}

/** The project live and opened to the caller: by an access of its own, or a board of it shared. */
async function requireProject(caller: Caller, projectId: string) {
  const state = await projectTarget(caller.grant, projectId);
  if (!state || state.archived) throw projectGone();
  const rows = await liveBoardsOf(caller.grant, [projectId]);
  const accesses = await boardAccessesOf(caller.grant, reachOf(caller), [projectId], rows);
  const own = accesses.projects.get(projectId) ?? null;
  const seen = rows.filter((row) => accesses.boards.get(row.id));
  if (own === null && seen.length === 0) throw projectGone();
  return { own, rows, accesses: accesses.boards };
}

/** PRJ-08: each board's first page, its live nodes framed by their bounds, all read in one query. */
async function previewsOf(grant: Grant, pages: readonly PageRow[]) {
  const first = new Map<string, PageRow>();
  for (const page of pages) if (!first.has(page.boardId)) first.set(page.boardId, page);
  const byPage = new Map<string, PreviewNodeRow[]>();
  for (const node of await previewNodesOf(
    grant,
    [...first.values()].map((page) => page.id),
  )) {
    const held = byPage.get(node.pageId) ?? [];
    held.push(node);
    byPage.set(node.pageId, held);
  }
  const previews = new Map<string, BoardCardDTO["preview"]>();
  for (const [boardId, page] of first) {
    const nodes = byPage.get(page.id) ?? [];
    if (nodes.length === 0) continue;
    const left = Math.min(...nodes.map((node) => node.x));
    const top = Math.min(...nodes.map((node) => node.y));
    previews.set(boardId, {
      w: Math.max(...nodes.map((node) => node.x + node.w)) - left,
      h: Math.max(...nodes.map((node) => node.y + node.h)) - top,
      nodes: nodes.map((node) => ({
        id: node.id,
        kind: node.kind,
        depth: node.depth,
        x: node.x - left,
        y: node.y - top,
        w: node.w,
        h: node.h,
        color: node.color,
      })),
    });
  }
  return previews;
}

/** A board just made counts as just changed. */
const lastChangedFirst = (a: BoardRow, b: BoardRow) =>
  b.lastChangedAt.getTime() - a.lastChangedAt.getTime() || a.id.localeCompare(b.id);

/** PRJ-05, PRJ-08: the project's boards the caller may open, the last changed first, each with its figures. */
export async function listBoards(
  caller: Caller,
  projectId: string,
  q: string | undefined,
): Promise<BoardCardDTO[]> {
  const { grant } = caller;
  const { rows, accesses } = await requireProject(caller, projectId);
  const words = folded(q ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const listed = rows
    .filter((row) => accesses.get(row.id) && words.every((word) => folded(row.name).includes(word)))
    .sort(lastChangedFirst);
  return cardsOf(grant, listed, accesses);
}

/** Boards as their cards show them: their figures, their last change, their look. */
async function cardsOf(
  grant: Grant,
  listed: readonly BoardRow[],
  accesses: ReadonlyMap<string, Access | null | undefined>,
): Promise<BoardCardDTO[]> {
  const ids = listed.map((row) => row.id);
  const byProject = new Map<string, BoardRow[]>();
  for (const row of listed)
    byProject.set(row.projectId, [...(byProject.get(row.projectId) ?? []), row]);
  const [pages, screens, peoples, drawn, covers] = await Promise.all([
    livePagesOf(grant, ids),
    boardFiguresHook.get().screens(grant, ids),
    Promise.all(
      [...byProject].map(([projectId, rows]) =>
        boardPeopleOn(
          grant,
          projectId,
          rows.map((row) => row.id),
        ),
      ),
    ),
    boardFiguresHook.get().previews(grant, listed),
    boardFiguresHook.get().covers(grant, listed),
  ]);
  const people = new Map(peoples.flatMap((counts) => [...counts]));
  const previews = await previewsOf(grant, pages);
  return listed.map((row) => ({
    id: row.id,
    name: row.name,
    figures: {
      pages: pages.filter((page) => page.boardId === row.id).length,
      screens: screens.get(row.id) ?? 0,
      people: people.get(row.id) ?? 0,
    },
    lastChangedAt: row.lastChangedAt.toISOString(),
    myAccess: accesses.get(row.id) as Access,
    preview: previews.get(row.id) ?? { w: 0, h: 0, nodes: [] },
    previewUrl: drawn.get(row.id) ?? null,
    covers: covers.get(row.id) ?? [],
    revision: row.revision,
  }));
}

/**
 * BRD-49: the organization's live boards the caller may open, whatever their project, the last
 * changed first, `BOARD_LIMITS.recent` at most: the organization's home, as Figma's recent files.
 */
export async function recentBoards(caller: Caller): Promise<RecentBoardDTO[]> {
  const { grant } = caller;
  const names = await liveProjectNames(grant);
  const projectIds = [...names.keys()];
  const rows = await liveBoardsOf(grant, projectIds);
  const accesses = await boardAccessesOf(grant, reachOf(caller), projectIds, rows);
  const listed = rows
    .filter((row) => accesses.boards.get(row.id))
    .sort(lastChangedFirst)
    .slice(0, BOARD_LIMITS.recent);
  const cards = await cardsOf(grant, listed, accesses.boards);
  return cards.map((card, at) => {
    const projectId = listed[at]?.projectId ?? "";
    return { ...card, projectId, projectName: names.get(projectId) ?? "" };
  });
}

/**
 * BRD-45: the organization's live boards the caller may open whose name holds each word of `q`,
 * whatever their project, by name, `BOARD_LIMITS.found` at most. Names are folded here, not by the
 * database, so a search reads an accent as the list of a project does.
 */
export async function searchBoards(caller: Caller, q: string): Promise<BoardFoundDTO[]> {
  const { grant } = caller;
  const words = folded(q).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const projectIds = await liveProjectIds(grant);
  const named = (await liveBoardsOf(grant, projectIds)).filter((row) =>
    words.every((word) => folded(row.name).includes(word)),
  );
  const accesses = await boardAccessesOf(grant, reachOf(caller), projectIds, named);
  return named
    .filter((row) => accesses.boards.get(row.id))
    .slice(0, BOARD_LIMITS.found)
    .map((row) => ({ id: row.id, name: row.name, projectId: row.projectId }));
}

/** BRD-01, BRD-09: the board, its tabs, the page asked for or its first, and the caller's access. */
export async function getBoard(caller: Caller, id: string, pageId?: string): Promise<BoardDTO> {
  const { board, access } = await requireBoard(caller, id, "view");
  const pages = await livePagesOf(caller.grant, [id]);
  const open = pages.find((page) => page.id === pageId) ?? pages[0];
  if (!open) throw boardGone();
  const [page, filesSeal] = await Promise.all([
    pageDTO(caller.grant, open),
    pageContentHook.get().filesSeal(caller, board),
  ]);
  // Sealed: read again while it says the same, it answers 304 (`common/seal.ts`).
  return sealed({
    id: board.id,
    projectId: board.projectId,
    name: board.name,
    pages: pages.map(toTab),
    page: access === "edit" ? page : lookedAt(page),
    myAccess: access,
    background: board.background,
    pass: passUnderWay(board),
    lastChangedAt: board.lastChangedAt.toISOString(),
    revision: board.revision,
    filesSeal,
  });
}

/** The pass a board says is under way: its agent's, while its link wrote within its idle minutes. */
function passUnderWay(board: BoardRow): BoardDTO["pass"] {
  const { openPassAgent: agent, openPassAt: at } = board;
  if (!agent || !at) return null;
  const idle = Date.now() - at.getTime() >= VERSION_LIMITS.passIdleMinutes * MINUTE;
  return idle ? null : { agent, lastWriteAt: at.toISOString() };
}

/** PRJ-04, BRD-01: a board in the project, with one empty page. */
export async function createBoard(
  caller: Caller,
  projectId: string,
  input: CreateBoardInput,
): Promise<BoardDTO> {
  const { grant } = caller;
  const { own } = await requireProject(caller, projectId);
  // A link opened on a board alone sees that board's project and makes nothing in it: to it, the
  // project its scope does not open is none.
  if (caller.agent && !opensProject(caller.agent.scope, projectId))
    throw notFound("No such project", "PROJECT_NOT_FOUND");
  if (own !== "edit") throw forbidden("Your access does not allow this");
  const made = await withTransaction(async (tx) => {
    // A bound, not a quota: two creations at once on the last place may both pass it.
    if ((await countLiveBoards(grant, projectId, tx)) >= BOARD_LIMITS.perProject) {
      throw new AppError("The project holds as many boards as it may", "BOARD_LIMIT_REACHED");
    }
    const board = await insertBoard(grant, { projectId, name: input.name }, tx);
    await insertPage(grant, { boardId: board.id, name: FIRST_PAGE, position: 0 }, tx);
    await recordAudit(
      {
        grant,
        action: "board.created",
        actor: caller.actor,
        targetType: "board",
        targetId: board.id,
        boards: [board],
        metadata: { name: board.name },
      },
      tx,
    );
    return board;
  });
  return getBoard(caller, made.id);
}

/** BRD-05, BRD-42: a new name, another background, or both, against the revision read. */
export async function updateBoard(
  caller: Caller,
  id: string,
  ifMatch: IfMatch,
  input: UpdateBoardInput,
): Promise<BoardDTO> {
  const { grant } = caller;
  await requireBoard(caller, id, "edit");
  await withTransaction(async (tx) => {
    const before = await lockBoard(grant, id, tx);
    if (!before) throw boardGone();
    checkRevision(ifMatch, before.revision);
    const name = input.name !== undefined && input.name !== before.name ? input.name : undefined;
    const background =
      input.background !== undefined && input.background !== before.background
        ? input.background
        : undefined;
    if (name === undefined && background === undefined) return;
    await updateBoardRow(
      grant,
      id,
      {
        ...(name !== undefined ? { name } : {}),
        ...(background !== undefined ? { background } : {}),
      },
      tx,
    );
    if (name !== undefined)
      await recordAudit(
        {
          grant,
          action: "board.renamed",
          actor: caller.actor,
          targetType: "board",
          targetId: id,
          boards: [before],
          metadata: { from: before.name, to: name },
        },
        tx,
      );
    if (background !== undefined)
      await recordAudit(
        {
          grant,
          action: "board.background_changed",
          actor: caller.actor,
          targetType: "board",
          targetId: id,
          boards: [before],
          metadata: { name: name ?? before.name, background },
        },
        tx,
      );
  });
  return getBoard(caller, id);
}

/** Into the archives with its pages, 30 days (Deletion). */
export async function archiveBoard(caller: Caller, id: string): Promise<void> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, id, "edit");
  const project = await projectTarget(grant, board.projectId);
  const holds = (await boardFiguresHook.get().screens(grant, [id])).get(id) ?? 0;
  await withTransaction(async (tx) => {
    const row = await lockBoard(grant, id, tx);
    if (!row) throw boardGone();
    await setBoardArchived(grant, id, true, tx);
    await archiveSubject(
      grant,
      caller.user.id,
      {
        kind: "board",
        subjectId: id,
        label: row.name,
        place: project ? { kind: "project", name: project.name } : null,
        holds,
        within: { projectId: row.projectId },
      },
      tx,
    );
    await recordAudit(
      {
        grant,
        action: "board.archived",
        actor: caller.actor,
        targetType: "board",
        targetId: id,
        boards: [row],
        metadata: { name: row.name },
      },
      tx,
    );
  });
}

/** PRO-01: a page's screens in the board's order, the page asked for or the board's first. */
export async function playBoard(
  caller: Caller,
  id: string,
  pageId?: string,
): Promise<BoardPlayDTO> {
  const { access } = await requireBoard(caller, id, "view");
  const pages = await livePagesOf(caller.grant, [id]);
  const open = pages.find((page) => page.id === pageId) ?? pages[0];
  if (!open) throw boardGone();
  const [played, prototype, containers] = await Promise.all([
    pageContentHook.get().play(caller.grant, open.id),
    pageContentHook.get().prototype(caller.grant, open.id),
    containersOf(caller.grant, [open.id]),
  ]);
  return {
    boardId: id,
    pageId: open.id,
    screens: played.map(({ screen }) => screen),
    prototype: access === "edit" ? prototype : { ...prototype, broken: [] },
    flows: flowsOf(
      visibleNodes(containers),
      played.map(({ parentId, screen }) => ({ id: screen.id, parentId })),
    ),
  };
}

// Pages

/** BRD-02: a page among the tabs, everyone on the board seeing it once committed. */
export async function createPage(
  caller: Caller,
  boardId: string,
  input: CreatePageInput,
): Promise<PageDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "edit");
  const page = await withTransaction(async (tx) => {
    if (!(await holdBoard(caller, boardId, tx))) throw boardGone();
    const pages = await livePagesOf(grant, [boardId], tx);
    if (pages.length >= BOARD_LIMITS.pagesPerBoard) {
      throw new AppError("The board holds as many pages as it may", "PAGE_LIMIT_REACHED");
    }
    const position = Math.min(input.position, pages.length);
    await shiftPagesFrom(grant, boardId, position, tx);
    const made = await insertPage(grant, { boardId, name: input.name, position }, tx);
    await touchBoard(grant, boardId, !caller.agent, tx);
    await recordAudit(
      {
        grant,
        action: "page.created",
        actor: caller.actor,
        targetType: "page",
        targetId: made.id,
        boards: [board],
        metadata: { name: made.name, position },
      },
      tx,
    );
    return made;
  });
  return pageDTO(grant, page);
}

/** BRD-02: a page as the board's tab reads it. */
export async function getPage(caller: Caller, id: string): Promise<PageDTO> {
  const { page, access } = await requirePage(caller, id, "view");
  const read = await pageDTO(caller.grant, page);
  return access === "edit" ? read : lookedAt(read);
}

/** The live pages' positions, `moved` taken out and put back at `to`, numbered from 0. */
async function reorder(grant: Grant, boardId: string, moved: string, to: number, tx: Executor) {
  const pages = (await livePagesOf(grant, [boardId], tx)).filter((page) => page.id !== moved);
  const at = Math.min(to, pages.length);
  const order = [
    ...pages.slice(0, at).map((page) => page.id),
    moved,
    ...pages.slice(at).map((page) => page.id),
  ];
  const before = new Map(pages.map((page) => [page.id, page.position]));
  for (const [position, id] of order.entries()) {
    if (id !== moved && before.get(id) !== position) await setPagePosition(grant, id, position, tx);
  }
  return at;
}

/** BRD-02: a page renamed or moved among the tabs, against the revision read. */
export async function updatePage(
  caller: Caller,
  id: string,
  ifMatch: IfMatch,
  input: UpdatePageInput,
): Promise<PageDTO> {
  const { grant } = caller;
  const { board } = await requirePage(caller, id, "edit");
  await withTransaction(async (tx) => {
    if (!(await holdBoard(caller, board.id, tx))) throw pageGone();
    const before = await lockPage(grant, id, tx);
    if (!before) throw pageGone();
    checkRevision(ifMatch, before.revision);
    const audit = {
      grant,
      actor: caller.actor,
      targetType: "page" as const,
      targetId: id,
      boards: [board],
    };
    let position: number | undefined;
    if (input.position !== undefined && input.position !== before.position) {
      position = await reorder(grant, board.id, id, input.position, tx);
      await recordAudit(
        { ...audit, action: "page.moved", metadata: { from: before.position, to: position } },
        tx,
      );
    }
    await updatePageRow(grant, id, { name: input.name, position }, tx);
    if (input.name !== undefined && input.name !== before.name) {
      await recordAudit(
        { ...audit, action: "page.renamed", metadata: { from: before.name, to: input.name } },
        tx,
      );
    }
    await touchBoard(grant, board.id, !caller.agent, tx);
  });
  const page = await findPage(grant, id);
  if (!page) throw pageGone();
  return pageDTO(grant, page);
}

/** Into the archives with what it holds; a board keeps one page at least (BRD-01). */
export async function archivePage(caller: Caller, id: string): Promise<void> {
  const { grant } = caller;
  const { board } = await requirePage(caller, id, "edit");
  await withTransaction(async (tx) => {
    if (!(await holdBoard(caller, board.id, tx))) throw pageGone();
    const page = await lockPage(grant, id, tx);
    if (!page) throw pageGone();
    const pages = await livePagesOf(grant, [board.id], tx);
    if (pages.length <= 1) throw new AppError("A board keeps one page at least", "PAGE_IS_LAST");
    await setPageArchived(grant, id, true, tx);
    for (const [position, other] of pages.filter((row) => row.id !== id).entries()) {
      if (other.position !== position) await setPagePosition(grant, other.id, position, tx);
    }
    await touchBoard(grant, board.id, !caller.agent, tx);
    await archiveSubject(
      grant,
      caller.user.id,
      {
        kind: "page",
        subjectId: id,
        label: page.name,
        place: { kind: "board", name: board.name },
        holds: null,
        within: { projectId: board.projectId, boardId: board.id },
      },
      tx,
    );
    await recordAudit(
      {
        grant,
        action: "page.archived",
        actor: caller.actor,
        targetType: "page",
        targetId: id,
        boards: [board],
        metadata: { name: page.name },
      },
      tx,
    );
  });
}

// What other modules are handed

/** Filled into `access`' `targetsHook`: a board as a share sees it, archived when it or its project is. */
export async function boardTarget(grant: Grant, id: string): Promise<TargetState | null> {
  const board = await findBoard(grant, id);
  if (!board) return null;
  const project = await projectTarget(grant, board.projectId);
  if (!project) return null;
  return {
    projectId: board.projectId,
    name: board.name,
    archived: board.archivedAt !== null || project.archived,
  };
}

/** Filled into `access`' `targetsHook.names`: many boards named in one read. */
export const boardNames: NameTargets = async (grant, ids) =>
  ids.length === 0
    ? new Map()
    : new Map((await boardNamesOf(grant, ids)).map((row) => [row.id, row.name]));

/** Filled into `projects`' figures: a project's live boards, those the person may open, or all of them. */
export const projectBoards: ProjectFigure = async (grant, reach, projectIds) => {
  const rows = await liveBoardsOf(grant, projectIds);
  const counts = new Map<string, number>();
  const accesses =
    reach === null ? null : (await boardAccessesOf(grant, reach, projectIds, rows)).boards;
  for (const row of rows) {
    if (accesses && !accesses.get(row.id)) continue;
    counts.set(row.projectId, (counts.get(row.projectId) ?? 0) + 1);
  }
  return counts;
};

/** What holds a page, a zone or a section and waits archived: restore it first (ARC-03). */
async function archivedHolderOf(
  grant: Grant,
  boardId: string,
  tx: Executor,
): Promise<RestoreRefusal | null> {
  const board = await findBoard(grant, boardId, tx);
  if (!board) return { gone: true };
  if (board.archivedAt) return { heldBy: board.name };
  const project = await projectTarget(grant, board.projectId);
  if (!project) return { gone: true };
  return project.archived ? { heldBy: project.name } : null;
}

/** Filled into `archives`' `archivableHook`: the entry is locked, the rows changed without a lock. */
export const ARCHIVABLE_BOARD: ArchivableKind = {
  async restore(grant, entry, tx) {
    const board = await findBoard(grant, entry.subjectId, tx);
    if (!board) return { gone: true };
    const project = await projectTarget(grant, board.projectId);
    if (!project) return { gone: true };
    if (project.archived) return { heldBy: project.name };
    // A bound, not a quota, as `createBoard` holds it.
    if ((await countLiveBoards(grant, board.projectId, tx)) >= BOARD_LIMITS.perProject) {
      throw new AppError("The project holds as many boards as it may", "BOARD_LIMIT_REACHED");
    }
    await setBoardArchived(grant, entry.subjectId, false, tx);
    return null;
  },
  async purge(grant, entry, _how, tx) {
    await deleteBoardRow(grant, entry.subjectId, tx);
  },
};

export const ARCHIVABLE_PAGE: ArchivableKind = {
  // Its board's tabs and bound, read and changed under the board's lock, as `createPage` does.
  async hold(grant, entry, tx) {
    const page = await findPage(grant, entry.subjectId, tx);
    if (page) await lockBoard(grant, page.boardId, tx);
  },
  async restore(grant, entry, tx) {
    const page = await findPage(grant, entry.subjectId, tx);
    if (!page) return { gone: true };
    const held = await archivedHolderOf(grant, page.boardId, tx);
    if (held) return held;
    // Back as the last tab: the others closed the gap it left.
    const pages = await livePagesOf(grant, [page.boardId], tx);
    if (pages.length >= BOARD_LIMITS.pagesPerBoard) {
      throw new AppError("The board holds as many pages as it may", "PAGE_LIMIT_REACHED");
    }
    await setPagePosition(grant, page.id, pages.length, tx);
    await setPageArchived(grant, page.id, false, tx);
    return null;
  },
  async purge(grant, entry, _how, tx) {
    await deletePageRow(grant, entry.subjectId, tx);
  },
};

/** A zone or a section: back where it was, unless its page, its board or what holds it waits archived. */
export const ARCHIVABLE_NODE: ArchivableKind = {
  // Its page's revision and its board's last change move with it, under their locks, as a batch's.
  async hold(grant, entry, tx) {
    const node = await findNode(grant, entry.subjectId, tx);
    const page = node ? await findPage(grant, node.pageId, tx) : null;
    if (!page) return;
    await lockBoard(grant, page.boardId, tx);
    await lockPage(grant, page.id, tx);
  },
  async restore(grant, entry, tx) {
    const node = await findNode(grant, entry.subjectId, tx);
    if (!node) return { gone: true };
    const page = await findPage(grant, node.pageId, tx);
    if (!page) return { gone: true };
    if (page.archivedAt) return { heldBy: page.name };
    const held = await archivedHolderOf(grant, page.boardId, tx);
    if (held) return held;
    for (let at = node.parentId; at; ) {
      const parent = await findNode(grant, at, tx);
      if (!parent) break;
      if (parent.archivedAt) return { heldBy: parent.name };
      at = parent.parentId;
    }
    // Others hold the page at its revision: one past it shows them the zone back. Taken first, it
    // stamps the restored row alone: another's stale change of it is set aside; what it holds keeps
    // its stamps. Within a batch, the batch's reserved
    // revision is stamped over it (`changes.ts`, `restore`).
    const revision = await bumpPage(grant, page.id, tx);
    await setNodeArchived(grant, node.id, false, tx);
    await stampNode(grant, node.id, revision, tx);
    await touchBoard(grant, page.boardId, true, tx);
    return null;
  },
  async purge(grant, entry, _how, tx) {
    const node = await findNode(grant, entry.subjectId, tx);
    const page = node ? await findPage(grant, node.pageId, tx) : null;
    await deleteNodeRow(grant, entry.subjectId, tx);
    // The images it held name their files no more. Without the board's lock, which the entry ranks
    // after: a file a batch places meanwhile is marked at worst, never deleted while an object names it.
    if (page) await pageContentHook.get().settleImages(grant, page.boardId, tx);
  },
};

/** The zones and sections a page shows, and its objects: what an archived one holds left out (`screens`). */
export async function shownNodesOf(
  grant: Grant,
  pageIds: readonly string[],
  tx?: Executor,
): Promise<NodeRow[]> {
  return visibleNodes(await nodesOf(grant, pageIds, tx));
}

/**
 * The board each page or node of `ids` sits on, for `live`'s filter of a guest's changes: an id of
 * another organization, or of no such row, is left out.
 */
export async function boardsHolding(
  grant: Grant,
  kind: "page" | "node",
  ids: readonly string[],
): Promise<Map<string, string>> {
  const pageOf =
    kind === "page"
      ? new Map(ids.map((id) => [id, id]))
      : new Map((await nodePagesOf(grant, ids)).map((row) => [row.id, row.pageId]));
  const boardOfPage = new Map(
    (await pageBoardsOf(grant, [...new Set(pageOf.values())])).map((row) => [row.id, row.boardId]),
  );
  const held = new Map<string, string>();
  for (const [id, pageId] of pageOf) {
    const boardId = boardOfPage.get(pageId);
    if (boardId) held.set(id, boardId);
  }
  return held;
}
