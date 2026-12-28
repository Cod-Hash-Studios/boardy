import type { BoardPlayDTO } from "@app/types/modules/boards/dto";
import type {
  RestoredDTO,
  ScreenVersionDTO,
  VersionDetailDTO,
  VersionDTO,
} from "@app/types/modules/versions/dto";
import type { DeliverInput } from "@app/types/modules/versions/inputs";
import { type ApiRequestOptions, call, type MadeIn, writeOptions } from "../../api-client";

/** A board's history, the newest first (HIS-01). */
export async function listVersions(boardId: string, options: MadeIn): Promise<VersionDTO[]> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/versions",
    { params: { id: boardId } },
    options,
  );
  return data;
}

/** A version looked at: its tabs and the page asked for, as it was (HIS-02). */
export async function getVersion(
  id: string,
  pageId: string | null,
  options: MadeIn,
): Promise<VersionDetailDTO> {
  const { data } = await call(
    "GET /api/v1/versions/{id}",
    { params: { id }, query: pageId ? { page: pageId } : {} },
    options,
  );
  return data;
}

/** A page of a version played as it was (HIS-09). */
export async function playVersion(
  id: string,
  pageId: string,
  options: MadeIn,
): Promise<BoardPlayDTO> {
  const { data } = await call(
    "GET /api/v1/versions/{id}/play",
    { params: { id }, query: { page: pageId } },
    options,
  );
  return data;
}

/** A screen as each version of its board held it, the newest first (HIS-09). */
export async function screenVersions(
  screenId: string,
  options: MadeIn,
): Promise<ScreenVersionDTO[]> {
  const { data } = await call(
    "GET /api/v1/screens/{id}/versions",
    { params: { id: screenId } },
    options,
  );
  return data;
}

/** The board's state now, kept under a name (HIS-03). */
export async function nameVersion(
  boardId: string,
  name: string,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<VersionDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/versions",
    { params: { id: boardId }, body: { name } },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** The board, a section or a screen marked delivered as it was read (HIS-08). */
export async function deliverBoard(
  boardId: string,
  body: DeliverInput,
  write: { idempotencyKey: string; organization: string | null },
): Promise<VersionDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/deliveries",
    { params: { id: boardId }, body },
    writeOptions(write),
  );
  return data;
}

/** The whole board back to a version, what it replaced kept first (HIS-04). */
export async function restoreVersion(
  id: string,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<RestoredDTO> {
  const { data } = await call(
    "POST /api/v1/versions/{id}/restore",
    { params: { id } },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}
