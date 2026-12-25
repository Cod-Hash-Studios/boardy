import type {
  BoardFileDTO,
  BoardVideoPartDTO,
  BoardVideoUploadDTO,
} from "@app/types/modules/screens/dto";
import type { VideoPartInput, VideoUploadInput } from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { AppError } from "../../../common/errors";
import { withTransaction } from "../../../db/tenant";
import { recordAudit } from "../../audit";
import type { Caller } from "../../auth";
import { boardGone, lockBoard, requireBoard } from "../../boards";
import { type ObjectKey, PARTS_WINDOW_SECONDS, storage } from "../../storage";
import {
  boardFileUrl,
  readVideoUploadToken,
  type VideoUpload,
  videoUploadToken,
} from "../addresses";
import { insertBoardFile } from "../queries";
import { sniffVideo } from "../sniff";
import { spendPlaced, spendSent } from "./budget";
import { answered, assertRoomFor, assertWithinBounds, tokenOf, tooLarge } from "./common";

/**
 * BRD-06: a video placed on the board, too large for one request, sent in parts through the store's
 * upload in parts: its first part begins it, each after in base64, the last making it whole. Nothing
 * of it is held in memory past one part, and it is read back a range at a time to be checked
 * (`finishParts`). Every call to the store comes before the transaction, which an idempotent
 * route's first write opens.
 */

const PART_BYTES = SCREEN_LIMITS.videoPartBytes;

const failed = () =>
  new AppError("The video's upload cannot be made whole: send it again", "CONFLICT");

/** A part's bytes, of the size its place asks: `partBytes` but the last, what remains for it. */
function partOf(data: string, part: number, size: number): { bytes: Uint8Array; last: boolean } {
  // Base64 is a third larger than its bytes: refused before decoding a body past a part.
  if (data.length > Math.ceil((PART_BYTES * 4) / 3) + 4) throw tooLarge(PART_BYTES);
  const bytes = new Uint8Array(Buffer.from(data, "base64"));
  const count = Math.ceil(size / PART_BYTES);
  const last = part === count;
  const expected = last ? size - PART_BYTES * (count - 1) : PART_BYTES;
  if (part > count || bytes.byteLength !== expected) throw failed();
  return { bytes, last };
}

/** One part sent; the last makes the video whole, checks it and makes it a file of the board. */
async function receive(
  caller: Caller,
  board: { id: string; projectId: string },
  upload: VideoUpload,
  key: ObjectKey,
  { bytes, last }: { bytes: Uint8Array; last: boolean },
  part: number,
): Promise<BoardFileDTO | null> {
  const { grant } = caller;
  let stored: Awaited<ReturnType<typeof storage.finishParts>>;
  try {
    await storage.sendPart(grant, key, upload.upload, part, bytes);
    if (!last) return null;
    stored = await storage.finishParts(
      grant,
      "screens.board-file",
      key,
      upload.upload,
      PART_BYTES,
      sniffVideo,
    );
  } catch (error) {
    answered(error, SCREEN_LIMITS.videoBytes, failed);
  }
  const made = await withTransaction(async (tx) => {
    if (!(await lockBoard(grant, board.id, tx))) throw boardGone();
    await assertWithinBounds(grant, upload.size, 0, tx);
    const row = await insertBoardFile(
      grant,
      {
        boardId: board.id,
        fileKey: stored.key,
        mediaType: stored.mediaType,
        sizeBytes: stored.bytes,
      },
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
        metadata: { mediaType: stored.mediaType, bytes: stored.bytes },
      },
      tx,
    );
    return row;
  });
  return { fileKey: stored.key, url: boardFileUrl(tokenOf(grant, board), `files/${made.id}`) };
}

/** Begins a video's upload with its first part. */
export async function startBoardVideo(
  caller: Caller,
  boardId: string,
  input: VideoUploadInput,
): Promise<BoardVideoUploadDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "edit");
  if (input.size > SCREEN_LIMITS.videoBytes) throw tooLarge(SCREEN_LIMITS.videoBytes);
  // All that can refuse it is judged before the store begins it.
  const first = partOf(input.data, 1, input.size);
  await assertRoomFor(grant, input.size);
  await spendPlaced(grant, input.size);
  await spendSent(caller, first.bytes.byteLength);
  let started: Awaited<ReturnType<typeof storage.startParts>>;
  try {
    started = await storage.startParts(grant, "screens.board-file", {
      bytes: input.size,
      mediaType: input.mediaType,
      sha256: input.sha256,
    });
  } catch (error) {
    answered(error, SCREEN_LIMITS.videoBytes, failed);
  }
  const upload: VideoUpload = {
    organizationId: grant.organizationId,
    boardId,
    key: started.key,
    upload: started.upload,
    size: input.size,
  };
  let file: BoardFileDTO | null;
  try {
    file = await receive(caller, board, upload, started.key, first, 1);
  } catch (error) {
    // Its sender never learns its name, so no other part will come.
    if (!first.last) await storage.abandonParts(grant, started.key, started.upload);
    throw error;
  }
  return {
    upload: videoUploadToken(upload, PARTS_WINDOW_SECONDS),
    partBytes: PART_BYTES,
    file,
  };
}

/** A part after the first; the last, of the size declared, answers the video's file. */
export async function sendBoardVideoPart(
  caller: Caller,
  boardId: string,
  input: VideoPartInput,
): Promise<BoardVideoPartDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "edit");
  const upload = readVideoUploadToken(input.upload);
  if (!upload || upload.organizationId !== grant.organizationId || upload.boardId !== boardId)
    throw failed();
  const key = storage.partsKeyOf(grant, "screens.board-file", upload.key);
  if (!key) throw failed();
  const part = partOf(input.data, input.part, upload.size);
  try {
    await assertRoomFor(grant, upload.size);
  } catch (error) {
    // The organization filled up since its start: it will never be whole.
    if (error instanceof AppError) await storage.abandonParts(grant, key, upload.upload);
    throw error;
  }
  await spendSent(caller, part.bytes.byteLength);
  return { file: await receive(caller, board, upload, key, part, input.part) };
}
