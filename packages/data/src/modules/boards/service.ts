import type {
  BoardCardDTO,
  BoardDTO,
  BoardFoundDTO,
  PageChangesResultDTO,
  PageDTO,
  PublicationDTO,
  PublicLinkDTO,
  RecentBoardDTO,
  SentThingsDTO,
} from "@app/types/modules/boards/dto";
import type {
  CreateBoardInput,
  CreatePageInput,
  CreatePublicationInput,
  PageChangesInput,
  SendThingsInput,
  UpdateBoardInput,
  UpdatePageInput,
  UpdatePublicationInput,
} from "@app/types/modules/boards/inputs";
import {
  type ApiRequestOptions,
  call,
  callUnless,
  type MadeIn,
  writeOptions,
} from "../../api-client";

export async function listBoards(
  projectId: string,
  q: string,
  options: MadeIn,
): Promise<BoardCardDTO[]> {
  const { data } = await call(
    "GET /api/v1/projects/{id}/boards",
    { params: { id: projectId }, query: q ? { q } : {} },
    options,
  );
  return data;
}

/** BRD-49: the boards the caller may open, whatever their project, the last changed first. */
export async function recentBoards(options: MadeIn): Promise<RecentBoardDTO[]> {
  const { data } = await call("GET /api/v1/recent-boards", {}, options);
  return data;
}

/** BRD-45: the organization's boards whose name holds the words, whatever their project. */
export async function searchBoards(q: string, options: MadeIn): Promise<BoardFoundDTO[]> {
  const { data } = await call("GET /api/v1/boards", { query: { q } }, options);
  return data;
}

/**
 * A board with its open page. `held` is the answer the caller already holds of it: while the board
 * still reads so, nothing is sent again and `held` itself is answered (`callUnless()`), which on a
 * page of a thousand screens spares a megabyte at every read that finds nothing new.
 */
export async function getBoard(
  id: string,
  pageId: string | undefined,
  options: MadeIn,
  held?: BoardDTO,
): Promise<BoardDTO> {
  const { data } = await callUnless(
    "GET /api/v1/boards/{id}",
    { params: { id }, query: pageId ? { page: pageId } : {} },
    held?.seal ? { data: held } : undefined,
    options,
  );
  return data;
}

export async function createBoard(
  projectId: string,
  input: CreateBoardInput,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<BoardDTO> {
  const { data } = await call(
    "POST /api/v1/projects/{id}/boards",
    { params: { id: projectId }, body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** PRJ-08: a board renamed, against the revision read. */
export async function updateBoard(
  id: string,
  input: UpdateBoardInput,
  { revision, organization }: { revision: number; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<BoardDTO> {
  const { data } = await call(
    "PATCH /api/v1/boards/{id}",
    { params: { id }, body: input },
    writeOptions({ revision, organization }, options),
  );
  return data;
}

/** BRD-41: a board's public link, its token or none, for who may share it. */
export async function getPublicLink(id: string, options: MadeIn): Promise<PublicLinkDTO> {
  const { data } = await call("GET /api/v1/boards/{id}/public-link", { params: { id } }, options);
  return data;
}

/** BRD-41: the link made, or taken back; made twice it is the same link. */
export async function setPublicLink(
  id: string,
  enabled: boolean,
  options: MadeIn,
): Promise<PublicLinkDTO> {
  const { data } = await call(
    "PUT /api/v1/boards/{id}/public-link",
    { params: { id }, body: { enabled } },
    options,
  );
  return data;
}

/** BRD-70: a board's published prototypes, for who may share it. */
export async function listPublications(
  boardId: string,
  options: MadeIn,
): Promise<PublicationDTO[]> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/publications",
    { params: { id: boardId } },
    options,
  );
  return data;
}

export async function publishPrototype(
  boardId: string,
  input: CreatePublicationInput,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<PublicationDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/publications",
    { params: { id: boardId }, body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

export async function updatePublication(
  id: string,
  input: UpdatePublicationInput,
  options: MadeIn,
): Promise<PublicationDTO> {
  const { data } = await call(
    "PATCH /api/v1/publications/{id}",
    { params: { id }, body: input },
    options,
  );
  return data;
}

/** Its address opens nothing ever again. */
export async function cutPublication(id: string, options: MadeIn): Promise<void> {
  await call("DELETE /api/v1/publications/{id}", { params: { id } }, options);
}

/** Into the archives with its pages, for 30 days. */
export async function archiveBoard(id: string, options: MadeIn): Promise<void> {
  await call("DELETE /api/v1/boards/{id}", { params: { id } }, options);
}

export async function createPage(
  boardId: string,
  input: CreatePageInput,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<PageDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/pages",
    { params: { id: boardId }, body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** A page as it stands, its revision with it. */
export async function getPage(id: string, options: MadeIn): Promise<PageDTO> {
  const { data } = await call("GET /api/v1/pages/{id}", { params: { id } }, options);
  return data;
}

/** BRD-51: a page renamed or moved among its board's, on the revision read. */
export async function updatePage(
  id: string,
  input: UpdatePageInput,
  { revision, organization }: { revision: number; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<PageDTO> {
  const { data } = await call(
    "PATCH /api/v1/pages/{id}",
    { params: { id }, body: input },
    writeOptions({ revision, organization }, options),
  );
  return data;
}

/** BRD-51: a page into the archives with what it holds, for 30 days; a board keeps one. */
export async function archivePage(id: string, options: MadeIn): Promise<void> {
  await call("DELETE /api/v1/pages/{id}", { params: { id } }, options);
}

/** A batch of gestures, applied on whatever revision was read (BRD-10). */
export async function changePage(
  id: string,
  changes: PageChangesInput["changes"],
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<PageChangesResultDTO> {
  const { data } = await call(
    "POST /api/v1/pages/{id}/changes",
    { params: { id }, body: { changes } },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** BRD-72: things of a page sent to another of its board, all of them or none. */
export async function sendThings(
  id: string,
  input: SendThingsInput,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<SentThingsDTO> {
  const { data } = await call(
    "POST /api/v1/pages/{id}/sent-things",
    { params: { id }, body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}
