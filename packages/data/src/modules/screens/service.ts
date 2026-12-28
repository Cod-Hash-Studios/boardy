import type { BoardPlayDTO } from "@app/types/modules/boards/dto";
import type {
  BoardCopyDTO,
  BoardFileDTO,
  BoardOutlineDTO,
  BoardPreviewDTO,
  BoundsDTO,
  CopyDestinationDTO,
  ExportDTO,
  PackageFilesDTO,
  PackageIndexDTO,
  ScreenDTO,
  ScreenEditedDTO,
  ScreenFileDTO,
  ScreenPackagesDTO,
  ScreenTreeDTO,
  VariablesDTO,
} from "@app/types/modules/screens/dto";
import type {
  ChangeElementsInput,
  CopyBoardInput,
  CreateExportInput,
  TakeBackInput,
  UpdateScreenInput,
} from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import {
  type ApiRequestOptions,
  call,
  callUnless,
  type MadeIn,
  writeOptions,
} from "../../api-client";
import { base64Of } from "../../base64";
import { afterItsWait } from "../../retry";

type Written = { idempotencyKey: string; organization: string | null };

/** PRO-01: a page's screens in the board's order, each at a signed address. */
export async function getPlay(
  boardId: string,
  pageId: string | undefined,
  options: MadeIn,
): Promise<BoardPlayDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/play",
    { params: { id: boardId }, query: pageId ? { page: pageId } : {} },
    options,
  );
  return data;
}

/** BRD-06: an image sent to be placed on the board by the page's batch. */
export async function uploadBoardFile(
  boardId: string,
  file: Blob,
  { idempotencyKey, organization }: Written,
  options: ApiRequestOptions = {},
): Promise<BoardFileDTO> {
  const body = { mediaType: file.type || "application/octet-stream", data: await base64Of(file) };
  const { data } = await afterItsWait("RATE_LIMITED", () =>
    call(
      "POST /api/v1/boards/{id}/files",
      { params: { id: boardId }, body },
      writeOptions({ idempotencyKey, organization }, options),
    ),
  );
  return data;
}

/** An image the project holds, copied to be placed on the board (BRD-06): `name` without its folder. */
export async function placeAsset(
  boardId: string,
  name: string,
  { idempotencyKey, organization }: Written,
  options: ApiRequestOptions = {},
): Promise<BoardFileDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/files",
    { params: { id: boardId }, body: { asset: name } },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** A file's SHA-256, hexadecimal, as the API checks a video against it once whole. */
async function sha256Of(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A part's own key, the action's with its number: inside its quotes when it is quoted. */
function partKey(key: string, part: number): string {
  return key.length >= 2 && key.startsWith('"') && key.endsWith('"')
    ? `"${key.slice(1, -1)}.${part}"`
    : `${key}.${part}`;
}

/**
 * BRD-06: a video sent in parts, the first beginning its upload, each after naming it, the last
 * answering its file. Each part takes its own key, derived from the action's, so a send repeated
 * after a lost answer is answered what was done, never done twice. `progress` hears the share sent.
 */
export async function uploadBoardVideo(
  boardId: string,
  file: Blob,
  { idempotencyKey, organization }: Written,
  progress: (sent: number) => void = () => {},
  options: ApiRequestOptions = {},
): Promise<BoardFileDTO> {
  const partBytes = SCREEN_LIMITS.videoPartBytes;
  const partOf = (part: number) => base64Of(file.slice((part - 1) * partBytes, part * partBytes));
  const count = Math.max(1, Math.ceil(file.size / partBytes));
  const first = {
    mediaType: file.type || "application/octet-stream",
    size: file.size,
    sha256: await sha256Of(file),
    data: await partOf(1),
  };
  const { data: begun } = await afterItsWait("RATE_LIMITED", () =>
    call(
      "POST /api/v1/boards/{id}/videos",
      { params: { id: boardId }, body: first },
      writeOptions({ idempotencyKey: partKey(idempotencyKey, 1), organization }, options),
    ),
  );
  progress(1 / count);
  let made = begun.file;
  for (let part = 2; part <= count; part++) {
    const body = { upload: begun.upload, part, data: await partOf(part) };
    const { data } = await afterItsWait("RATE_LIMITED", () =>
      call(
        "PUT /api/v1/boards/{id}/videos",
        { params: { id: boardId }, body },
        writeOptions({ idempotencyKey: partKey(idempotencyKey, part), organization }, options),
      ),
    );
    progress(part / count);
    made = data.file;
  }
  if (!made) throw new Error("The video's last part answered no file");
  return made;
}

/** PRJ-08: the board's first page as this browser shows it, sent to be its card's picture. */
export async function captureBoardPreview(
  boardId: string,
  picture: Blob,
  { idempotencyKey, organization }: Written,
  options: ApiRequestOptions = {},
): Promise<BoardPreviewDTO> {
  const { data } = await call(
    "PUT /api/v1/boards/{id}/preview",
    { params: { id: boardId }, body: { mediaType: picture.type, data: await base64Of(picture) } },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** BRD-47: the organizations and projects a board may be copied to. */
export async function getCopyDestinations(
  boardId: string,
  options: MadeIn,
): Promise<CopyDestinationDTO[]> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/copy-destinations",
    { params: { id: boardId } },
    options,
  );
  return data;
}

/** BRD-47: the board copied whole, to a project of this organization or another of the person's. */
export async function copyBoard(
  boardId: string,
  input: CopyBoardInput,
  { idempotencyKey, organization }: Written,
  options: ApiRequestOptions = {},
): Promise<BoardCopyDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/copies",
    { params: { id: boardId }, body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

export async function createExport(
  boardId: string,
  input: CreateExportInput,
  { idempotencyKey, organization }: Written,
  options: ApiRequestOptions = {},
): Promise<ExportDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/exports",
    { params: { id: boardId }, body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

export async function getExport(id: string, options: MadeIn): Promise<ExportDTO> {
  const { data } = await call("GET /api/v1/exports/{id}", { params: { id } }, options);
  return data;
}

export async function getBounds(options: MadeIn): Promise<BoundsDTO> {
  const { data } = await call("GET /api/v1/organization/bounds", {}, options);
  return data;
}

/** BRD-05, PRO-12: a screen renamed by hand, or made the start of its page's prototype, against the revision read. */
export async function changeScreen(
  id: string,
  change: Pick<UpdateScreenInput, "title" | "starts">,
  { revision, organization }: { revision: number; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<ScreenDTO> {
  const { data } = await call(
    "PATCH /api/v1/screens/{id}",
    { params: { id }, body: change },
    writeOptions({ revision, organization }, options),
  );
  return data;
}

/** BRD-55: a screen's elements as a person reads them, each on its own line. */
export async function getScreenTree(
  boardId: string,
  path: string,
  options: MadeIn,
): Promise<ScreenTreeDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/screens/{path}/tree",
    { params: { id: boardId, path }, query: { whole: "1" } },
    options,
  );
  return data;
}

/** The project's sheet as it is written, whose variables a screen's own style names. */
export async function getVariables(projectId: string, options: MadeIn): Promise<VariablesDTO> {
  const { data } = await call(
    "GET /api/v1/projects/{id}/variables",
    { params: { id: projectId } },
    options,
  );
  return data;
}

/** What a board holds: its screens, its parts and its project's files. */
export async function getOutline(boardId: string, options: MadeIn): Promise<BoardOutlineDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/outline",
    { params: { id: boardId }, query: {} },
    options,
  );
  return data;
}

/** BRD-50: a screen's elements changed by hand on the board, against the file it was served with. */
export async function editScreen(
  boardId: string,
  path: string,
  input: ChangeElementsInput,
  { idempotencyKey, organization }: Written,
  options: ApiRequestOptions = {},
): Promise<ScreenEditedDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/screens/{path}/edits",
    { params: { id: boardId, path }, body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** BRD-59: a change by hand taken back, as its own answer said how. */
export async function takeBackEdit(
  boardId: string,
  path: string,
  input: TakeBackInput,
  { idempotencyKey, organization }: Written,
  options: ApiRequestOptions = {},
): Promise<ScreenEditedDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/screens/{path}/edits/undo",
    { params: { id: boardId, path }, body: input },
    writeOptions({ idempotencyKey, organization }, options),
  );
  return data;
}

/** BRD-57: a screen's file, each element bearing its place in it. Data to read, never a page to show. */
export async function getScreenFile(
  boardId: string,
  path: string,
  options: MadeIn,
): Promise<ScreenFileDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/screens/{path}",
    { params: { id: boardId, path }, query: { places: "1" } },
    options,
  );
  return data;
}

/**
 * A screen's page kept on the machine: the board's own reads, sent
 * by its engine rather than through a query, since what they answer lives in the machine's store.
 * `ahead`: a read ahead, which the API lets wait behind the screen looked at.
 */
export async function getScreenPackages(
  boardId: string,
  screenIds: readonly string[],
  ahead: boolean,
  options: MadeIn,
): Promise<ScreenPackagesDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/packages",
    {
      params: { id: boardId },
      query: { screens: screenIds.join(","), ...(ahead ? { ahead: "1" } : {}) },
    },
    options,
  );
  return data;
}

/** The files a board's screens may name, sealed: read again unchanged, `held` is answered. */
export async function getPackageIndex(
  boardId: string,
  options: MadeIn,
  held?: PackageIndexDTO,
): Promise<PackageIndexDTO> {
  const { data } = await callUnless(
    "GET /api/v1/boards/{id}/package-index",
    { params: { id: boardId } },
    held ? { data: held } : undefined,
    options,
  );
  return data;
}

export async function getPackageFiles(
  boardId: string,
  paths: readonly string[],
  ahead: boolean,
  options: MadeIn,
): Promise<PackageFilesDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/package-files",
    {
      params: { id: boardId },
      query: { paths: paths.join(","), ...(ahead ? { ahead: "1" } : {}) },
    },
    options,
  );
  return data;
}
