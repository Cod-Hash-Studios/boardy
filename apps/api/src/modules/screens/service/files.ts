import type { AssetDTO, BoardFileDTO, BoardPreviewDTO } from "@app/types/modules/screens/dto";
import {
  ASSET_TYPES,
  BOARD_FILE_MEDIA_TYPES,
  BOARD_VIDEO_MEDIA_TYPES,
} from "@app/types/modules/screens/enums";
import type {
  BoardFileInput,
  FileUploadInput,
  PutVariablesInput,
} from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { AppError, issueAt } from "../../../common/errors";
import { type Grant, type Tx, withTransaction } from "../../../db/tenant";
import { type AuditActor, recordAudit } from "../../audit";
import type { Caller } from "../../auth";
import { boardGone, lockBoard, requireBoard } from "../../boards";
import type { ObjectKey } from "../../storage";
import { boardFileUrl } from "../addresses";
import { loadsIn } from "../html";
import {
  type AssetRow,
  assetsOfProject,
  findVariables,
  insertBoardFile,
  lockAsset,
  upsertAsset,
  upsertPreview,
  upsertVariables,
  type Writing,
} from "../queries";
import { imageSize, sniffType } from "../sniff";
import { spendPlaced, spendSent } from "./budget";
import {
  assertRoomFor,
  assertWithinBounds,
  boundedText,
  copyStored,
  FileTaken,
  fileChanged,
  judgeOver,
  readFile,
  requireProject,
  requireProjectWriter,
  storeFile,
  tellFolders,
  tokenOf,
  tooLarge,
  typeRefused,
} from "./common";
import { holdBoardsOf, redrawLoading, redrawShowing } from "./loads";

/** The bytes of an upload, bounded, its sniffed type one the route takes and the one it declares. */
function decodedFile(
  input: FileUploadInput,
  allowed: readonly string[],
  bound: number = SCREEN_LIMITS.fileBytes,
): { bytes: Uint8Array; mediaType: string } {
  // Base64 is a third larger than its bytes: refused before decoding a body past the bound.
  if (input.data.length > Math.ceil((bound * 4) / 3) + 4) throw tooLarge(bound);
  const bytes = new Uint8Array(Buffer.from(input.data, "base64"));
  if (bytes.byteLength > bound) throw tooLarge(bound);
  const declared = input.mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  const sniffed = sniffType(bytes);
  if (
    !sniffed ||
    !allowed.includes(sniffed) ||
    (declared !== sniffed && !(declared === "image/jpg" && sniffed === "image/jpeg"))
  )
    throw typeRefused();
  return { bytes, mediaType: sniffed };
}

/** The type an asset's name says, which its bytes agree with. */
const TYPES: Readonly<Record<string, string>> = ASSET_TYPES;
export const typeOfName = (name: string) => TYPES[name.split(".").pop() ?? ""];

/**
 * A project's asset, `assets/<name>` in its screens: an image, a font or a 3D model, counted in the organization's
 * bytes. Written whole; the file before is no longer named, and the store's sweep takes it.
 */
export async function putAsset(
  caller: Caller,
  projectId: string,
  name: string,
  input: FileUploadInput,
): Promise<AssetDTO> {
  const { grant } = caller;
  // Access first: a caller who may not write decodes nothing.
  await requireProjectWriter(caller, projectId);
  const file = decodedFile(input, Object.values(ASSET_TYPES));
  if (typeOfName(name) !== file.mediaType) throw typeRefused();
  const [before] = await assetsOfProject(grant, projectId, [name]);
  await assertRoomFor(grant, file.bytes.byteLength - (before?.sizeBytes ?? 0));
  await spendSent(caller, file.bytes.byteLength);
  const stored = await storeFile(grant, "screens.asset", file.bytes, file.mediaType);
  const written = await nameAsset(grant, caller.actor, projectId, name, {
    ...stored,
    mediaType: file.mediaType,
  });
  if (!written) throw new Error("An asset written over is always written");
  return written;
}

/**
 * Names a file just stored as the project's asset, within the organization's bounds, and draws again
 * the screens that load it: an image often arrives after the screen that shows it. `null` when the
 * project has that name already and `overwrite` is false; the store's sweep then takes the file.
 */
export async function nameAsset(
  grant: Grant,
  actor: AuditActor,
  projectId: string,
  name: string,
  file: { key: ObjectKey; sha256: string; bytes: number; mediaType: string },
  overwrite = true,
): Promise<AssetDTO | null> {
  const path = `assets/${name}`;
  const written = await withTransaction(async (tx) => {
    const boards = await holdBoardsOf(grant, projectId, tx);
    const before = await lockAsset(grant, projectId, name, tx);
    if (before && !overwrite) return false;
    await assertWithinBounds(grant, file.bytes - (before?.sizeBytes ?? 0), 0, tx);
    const named = await upsertAsset(
      grant,
      {
        projectId,
        name,
        fileKey: file.key,
        fileSha256: file.sha256,
        mediaType: file.mediaType,
        sizeBytes: file.bytes,
      },
      overwrite,
      tx,
    );
    if (!named) return false;
    if (before?.fileSha256 !== file.sha256)
      await redrawShowing(grant, projectId, boards, [path], tx);
    await recordAudit(
      {
        grant,
        action: "asset.written",
        actor,
        targetType: "asset",
        targetId: projectId,
        boards,
        metadata: { path, bytes: file.bytes },
      },
      tx,
    );
    return true;
  });
  if (!written) return null;
  await tellFolders(grant, { projectId }, { subject: "asset", path, sha256: file.sha256 });
  return { path, sha256: file.sha256, size: file.bytes };
}

/**
 * Of the images some texts name, those of the project `from` that `to` lacks, and the paths `to`
 * gives to another image, which stays.
 */
export async function imagesBeside(
  grant: Grant,
  { from, to }: { from: string; to: string },
  texts: readonly string[],
): Promise<{ lacking: AssetRow[]; other: string[] }> {
  const named = new Set(texts.flatMap((text) => loadsIn(text, "").paths));
  if (from === to || ![...named].some((path) => path.startsWith("assets/")))
    return { lacking: [], other: [] };
  const [there, here] = await Promise.all([
    assetsOfProject(grant, from),
    assetsOfProject(grant, to),
  ]);
  const held = new Map(here.map(({ name, fileSha256 }) => [name, fileSha256]));
  const wanted = there.filter(({ name }) => named.has(`assets/${name}`));
  return {
    lacking: wanted.filter(({ name }) => !held.has(name)),
    other: wanted
      .filter(({ name, fileSha256 }) => (held.get(name) ?? fileSha256) !== fileSha256)
      .map(({ name }) => `assets/${name}`),
  };
}

/**
 * A project's variables sheet, which its screens link as `variables.css` (Screens): those that load it show it on their next frame and are drawn again.
 */
export async function putVariables(
  caller: Caller,
  projectId: string,
  input: PutVariablesInput,
  over?: Writing["over"],
): Promise<AssetDTO> {
  const { linkId } = await requireProjectWriter(caller, projectId);
  return (await writeSheet(caller, projectId, input, { linkId, over }, async () => null)).sheet;
}

/** The sheet changed by whoever may change the project, from the one they read (`base`, `null` for none); `record` in the same transaction. */
export async function changeVariables<T>(
  caller: Caller,
  projectId: string,
  { css, base }: { css: string; base: string | null },
  record: (sha256: string, tx: Tx) => Promise<T>,
): Promise<T> {
  await requireProject(caller, projectId, "edit");
  const linkId = caller.agent?.linkId ?? null;
  const input = { css, base: base ?? undefined };
  const over = base === null ? "none" : undefined;
  try {
    return (await writeSheet(caller, projectId, input, { linkId, over }, record)).recorded;
  } catch (error) {
    throw error instanceof FileTaken ? fileChanged("variables sheet") : error;
  }
}

async function writeSheet<T>(
  caller: Caller,
  projectId: string,
  input: PutVariablesInput,
  { linkId, over }: Pick<Writing, "linkId" | "over">,
  record: (sha256: string, tx: Tx) => Promise<T>,
): Promise<{ sheet: AssetDTO; recorded: T }> {
  const { grant } = caller;
  const bytes = boundedText(input.css, SCREEN_LIMITS.variablesBytes);
  const held = await findVariables(grant, projectId);
  await assertRoomFor(grant, bytes.byteLength - (held?.sizeBytes ?? 0));
  await spendSent(caller, bytes.byteLength);
  const stored = await storeFile(grant, "screens.variables", bytes, "text/css");
  const recorded = await withTransaction(async (tx) => {
    const boards = await holdBoardsOf(grant, projectId, tx);
    const before = await findVariables(grant, projectId, tx);
    judgeOver("variables sheet", before, stored.sha256, { linkId, base: input.base, over });
    await assertWithinBounds(grant, stored.bytes - (before?.sizeBytes ?? 0), 0, tx);
    const written = await upsertVariables(
      grant,
      {
        projectId,
        fileKey: stored.key,
        fileSha256: stored.sha256,
        sizeBytes: stored.bytes,
        loads: loadsIn(input.css, stored.sha256),
        writtenByAgentLinkId: linkId,
      },
      tx,
      { base: input.base, over },
    );
    // Written since it was judged: a project with no board has none to hold.
    if (!written) throw over === "none" ? new FileTaken() : fileChanged("variables sheet");
    if (before?.fileSha256 !== stored.sha256)
      await redrawLoading(grant, boards, (paths) => paths.has("variables.css"), "sheet", tx);
    await recordAudit(
      {
        grant,
        action: "variables.written",
        actor: caller.actor,
        targetType: "variables",
        targetId: projectId,
        boards,
        metadata: { bytes: stored.bytes },
      },
      tx,
    );
    return record(stored.sha256, tx);
  });
  await tellFolders(
    grant,
    { projectId },
    { subject: "variables", path: "variables.css", sha256: stored.sha256 },
  );
  return {
    sheet: { path: "variables.css", sha256: stored.sha256, size: stored.bytes },
    recorded,
  };
}

const refusedAsset = (message: string) =>
  new AppError(message, "VALIDATION_ERROR", { issues: [issueAt("body", ["asset"], message)] });

/** What a board shows of its project's assets: an image but an SVG, which runs scripts, or a video. */
const PLACEABLE: readonly string[] = [...BOARD_FILE_MEDIA_TYPES, ...BOARD_VIDEO_MEDIA_TYPES];

/**
 * An asset of the board's own project, copied by the store: the board keeps its file when the asset is
 * written over or goes. A video's bytes are never read here (BRD-06).
 */
async function copiedAsset(grant: Grant, projectId: string, name: string) {
  const [asset] = await assetsOfProject(grant, projectId, [name]);
  if (!asset) throw refusedAsset(`The board's project holds no assets/${name}`);
  if (!PLACEABLE.includes(asset.mediaType))
    throw refusedAsset(
      "Only a PNG, a JPEG, a WebP, a GIF or a video is placed; show an SVG in a screen",
    );
  const video = asset.mediaType.startsWith("video/");
  if (!video && asset.sizeBytes > SCREEN_LIMITS.fileBytes) throw tooLarge(SCREEN_LIMITS.fileBytes);
  await assertRoomFor(grant, asset.sizeBytes);
  await spendPlaced(grant, asset.sizeBytes);
  const size = video ? null : imageSize(await readFile(grant, "screens.asset", asset.fileKey));
  const stored = await copyStored(grant, grant, "screens.board-file", asset.fileKey);
  return { ...stored, mediaType: asset.mediaType, ...(size ? { size } : {}) };
}

/**
 * BRD-06: an image sent to be placed on the board, or a file its project holds; the page's batch
 * places it as an object.
 */
export async function addBoardFile(
  caller: Caller,
  boardId: string,
  input: BoardFileInput,
): Promise<BoardFileDTO> {
  const { grant } = caller;
  // Placed by whoever may `edit` the board, a person by hand as an agent (BRD-06); access first.
  const { board } = await requireBoard(caller, boardId, "edit");
  let stored: Awaited<ReturnType<typeof storeFile>> & Pick<BoardFileDTO, "size">;
  let mediaType: string;
  if (input.asset !== undefined) {
    ({ mediaType, ...stored } = await copiedAsset(grant, board.projectId, input.asset));
  } else {
    const { mediaType: declared = "", data = "" } = input;
    const file = decodedFile({ mediaType: declared, data }, BOARD_FILE_MEDIA_TYPES);
    mediaType = file.mediaType;
    await assertRoomFor(grant, file.bytes.byteLength);
    await spendPlaced(grant, file.bytes.byteLength);
    await spendSent(caller, file.bytes.byteLength);
    stored = await storeFile(grant, "screens.board-file", file.bytes, mediaType);
  }
  const made = await withTransaction(async (tx) => {
    if (!(await lockBoard(grant, boardId, tx))) throw boardGone();
    await assertWithinBounds(grant, stored.bytes, 0, tx);
    const row = await insertBoardFile(
      grant,
      { boardId, fileKey: stored.key, mediaType, sizeBytes: stored.bytes },
      tx,
    );
    await recordAudit(
      {
        grant,
        action: "file.added",
        actor: caller.actor,
        targetType: "file",
        targetId: row.id,
        boards: [board],
        metadata: { mediaType, bytes: stored.bytes },
      },
      tx,
    );
    return row;
  });
  return {
    fileKey: stored.key,
    url: boardFileUrl(tokenOf(grant, board), `files/${made.id}`),
    ...(input.asset !== undefined ? { mediaType, size: stored.size } : {}),
  };
}

/** What a browser's canvas encodes a capture as. */
const PREVIEW_MEDIA_TYPES = ["image/webp", "image/png", "image/jpeg"];

/**
 * PRJ-08: the board's first page as the browser of someone who edits it shows it, sent to be its
 * card's picture. It stands until the board, or a screen's image, changes after it: the worker then
 * draws the page again from its layout (`drawBoardPreview`), for a change no browser was there to see.
 */
export async function captureBoardPreview(
  caller: Caller,
  boardId: string,
  input: FileUploadInput,
): Promise<BoardPreviewDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "edit");
  const file = decodedFile(input, PREVIEW_MEDIA_TYPES, SCREEN_LIMITS.previewBytes);
  const stored = await storeFile(grant, "screens.image", file.bytes, file.mediaType);
  const drawnAt = await withTransaction(async (tx) => {
    if (!(await lockBoard(grant, boardId, tx))) throw boardGone();
    const at = await upsertPreview(grant, boardId, stored.key, tx, true);
    await recordAudit(
      {
        grant,
        action: "preview.captured",
        actor: caller.actor,
        targetType: "preview",
        targetId: boardId,
        boards: [board],
        metadata: { bytes: stored.bytes },
      },
      tx,
    );
    return at;
  });
  return {
    url: boardFileUrl(tokenOf(grant, board), `preview.png?v=${drawnAt.getTime()}`),
    drawnAt: drawnAt.toISOString(),
  };
}
