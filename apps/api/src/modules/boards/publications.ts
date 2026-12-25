import type { PublicationDTO, PublicPrototypeDTO } from "@app/types/modules/boards/dto";
import type { CreatePublication, UpdatePublicationInput } from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import type { ClientAddress } from "../../common/client-ip";
import { AppError, notFound } from "../../common/errors";
import { type Executor, type Grant, type Tx, withTransaction } from "../../db/tenant";
import { recordAudit } from "../audit";
import type { Caller } from "../auth";
import { projectTarget } from "../projects";
import { pageContentHook } from "./content";
import { flowsOf } from "./flows";
import { mint, spendPublicRead } from "./public-link";
import {
  type BoardRow,
  containersOf,
  deletePublicationRow,
  findPage,
  findPublication,
  insertPublication,
  lockBoard,
  type PublicationRow,
  pageNamesOf,
  publicationByToken,
  publicationsOf,
  updatePublicationRow,
} from "./queries";
import { boardGone, pageGone, requireBoard, visibleNodes } from "./service";

const publicationGone = () => notFound("No such published prototype", "PUBLICATION_NOT_FOUND");

/** Each row with what it shows named, and whether that is live, in two reads however many they are. */
async function publicationDTOs(
  grant: Grant,
  rows: readonly PublicationRow[],
  tx?: Executor,
): Promise<PublicationDTO[]> {
  const pageIds = [...new Set(rows.map((row) => row.pageId))];
  const containers = await containersOf(grant, pageIds, tx);
  const pages = new Map((await pageNamesOf(grant, pageIds, tx)).map((page) => [page.id, page]));
  const names = new Map(containers.map((container) => [container.id, container.name]));
  const shown = new Set(visibleNodes(containers).map((container) => container.id));
  return rows.map((row) => {
    const page = pages.get(row.pageId);
    return {
      id: row.id,
      name: row.name,
      token: row.token,
      pageId: row.pageId,
      pageName: page?.name ?? "",
      sectionId: row.sectionId,
      sectionName: row.sectionId ? (names.get(row.sectionId) ?? null) : null,
      startScreenId: row.startScreenId,
      device: row.device,
      open: !page?.archivedAt && (row.sectionId === null || shown.has(row.sectionId)),
      createdAt: row.createdAt.toISOString(),
    };
  });
}

async function publicationDTO(grant: Grant, row: PublicationRow, tx: Tx): Promise<PublicationDTO> {
  const [dto] = await publicationDTOs(grant, [row], tx);
  if (!dto) throw publicationGone();
  return dto;
}

function recordPublication(
  caller: Caller,
  action: "board.prototype_published" | "board.prototype_changed" | "board.prototype_cut",
  board: BoardRow,
  prototype: string,
  tx: Tx,
) {
  return recordAudit(
    {
      grant: caller.grant,
      action,
      actor: caller.actor,
      targetType: "board",
      targetId: board.id,
      boards: [board],
      metadata: { name: board.name, prototype },
    },
    tx,
  );
}

/** BRD-70: what a board has published, for who may share it. */
export async function listPublications(caller: Caller, boardId: string): Promise<PublicationDTO[]> {
  await requireBoard(caller, boardId, "edit");
  return publicationDTOs(caller.grant, await publicationsOf(caller.grant, boardId));
}

/**
 * BRD-70: a page of the board published, or one of its sections alone. The board is held, so two made
 * at once never pass the bound together. A start that is none of its screens is as none: one may leave
 * at any time, and the reading falls back then too.
 */
export async function publishPrototype(
  caller: Caller,
  boardId: string,
  input: CreatePublication,
): Promise<PublicationDTO> {
  const { grant } = caller;
  await requireBoard(caller, boardId, "edit");
  return withTransaction(async (tx) => {
    const board = await lockBoard(grant, boardId, tx);
    if (!board) throw boardGone();
    const page = await findPage(grant, input.pageId, tx);
    if (page?.boardId !== boardId || page.archivedAt) throw pageGone();
    if (input.sectionId !== null) {
      const shown = visibleNodes(await containersOf(grant, [page.id], tx));
      if (!shown.some((container) => container.id === input.sectionId))
        throw notFound("No such section on this page", "NODE_NOT_FOUND");
    }
    if ((await publicationsOf(grant, boardId, tx)).length >= BOARD_LIMITS.publications)
      throw new AppError(
        `A board has at most ${BOARD_LIMITS.publications} published prototypes`,
        "PUBLICATION_LIMIT_REACHED",
      );
    const row = await insertPublication(
      grant,
      { ...input, boardId, token: mint(), createdByUserId: caller.user.id },
      tx,
    );
    await recordPublication(caller, "board.prototype_published", board, row.name, tx);
    return publicationDTO(grant, row, tx);
  });
}

/** The publication's board, held: one of a board the caller may not reach answers as none. */
async function holdPublication(caller: Caller, id: string, tx: Tx): Promise<BoardRow> {
  const found = await findPublication(caller.grant, id, tx);
  if (!found) throw publicationGone();
  await requireBoard(caller, found.boardId, "edit", publicationGone);
  const board = await lockBoard(caller.grant, found.boardId, tx);
  if (!board) throw publicationGone();
  return board;
}

/** BRD-70: its name, its start or its format; its address stays. */
export async function updatePublication(
  caller: Caller,
  id: string,
  input: UpdatePublicationInput,
): Promise<PublicationDTO> {
  return withTransaction(async (tx) => {
    const board = await holdPublication(caller, id, tx);
    const row = await updatePublicationRow(caller.grant, id, input, tx);
    if (!row) throw publicationGone();
    await recordPublication(caller, "board.prototype_changed", board, row.name, tx);
    return publicationDTO(caller.grant, row, tx);
  });
}

/** BRD-71: cut, its token names nothing ever again. */
export async function cutPublication(caller: Caller, id: string): Promise<void> {
  await withTransaction(async (tx) => {
    const board = await holdPublication(caller, id, tx);
    const row = await deletePublicationRow(caller.grant, id, tx);
    if (!row) throw publicationGone();
    await recordPublication(caller, "board.prototype_cut", board, row.name, tx);
  });
}

type Published = NonNullable<Awaited<ReturnType<typeof publicationByToken>>>;

/** The paths a live publication shows and their screens; `null` while its section or its project is not. */
async function shownBy({ publication, projectId, grant }: Published) {
  const project = await projectTarget(grant, projectId);
  if (!project || project.archived) return null;
  const { id, pageId, sectionId } = publication;
  const containers = visibleNodes(await containersOf(grant, [pageId]));
  if (sectionId !== null && !containers.some((container) => container.id === sectionId))
    return null;
  const played = await pageContentHook.get().play(grant, pageId, id);
  const flows = flowsOf(
    containers,
    played.map(({ parentId, screen }) => ({ id: screen.id, parentId })),
    sectionId,
  );
  const shown = new Set(flows.flatMap((flow) => flow.screens));
  return {
    flows,
    shown,
    screens: played.flatMap(({ screen }) => (shown.has(screen.id) ? [screen] : [])),
  };
}

/** The board a publication's files are read from, and the screens it shows, each id by its path. */
export interface PublishedFiles {
  boardId: string;
  projectId: string;
  screens: ReadonlyMap<string, string>;
}

/** BRD-71: what a publication's addresses open now; `null` once cut, or while it opens nothing. */
export async function publishedFiles(grant: Grant, id: string): Promise<PublishedFiles | null> {
  const row = await findPublication(grant, id);
  // By its token, so what closes the prototype to its readers closes its files alike.
  const found = row && (await publicationByToken(row.token));
  const shown = found && (await shownBy(found));
  return shown
    ? {
        boardId: row.boardId,
        projectId: found.projectId,
        screens: new Map(shown.screens.map((screen) => [screen.path, screen.id])),
      }
    : null;
}

/**
 * BRD-71: the prototype a token names, for anyone. A token never made, one cut, and one whose section,
 * page, board or project waits in the archives answer alike.
 */
export async function readPublicPrototype(
  token: string,
  address: ClientAddress | null,
): Promise<PublicPrototypeDTO> {
  await spendPublicRead(address);
  const found = await publicationByToken(token);
  if (!found) throw publicationGone();
  const { publication, grant } = found;
  const [seen, prototype] = await Promise.all([
    shownBy(found),
    pageContentHook.get().prototype(grant, publication.pageId),
  ]);
  if (!seen) throw publicationGone();
  const { flows, shown, screens } = seen;
  const starts = [publication.startScreenId, prototype.startId];
  return {
    name: publication.name,
    device: publication.device,
    screens,
    prototype: {
      startId: starts.find((id) => id !== null && shown.has(id)) ?? null,
      links: prototype.links.filter(({ from, to }) => shown.has(from) && shown.has(to)),
      broken: [],
      states: prototype.states.filter(({ id }) => shown.has(id)),
    },
    flows,
  };
}
