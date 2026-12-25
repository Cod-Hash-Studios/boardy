import type { PartDTO, ScreenFileDTO } from "@app/types/modules/screens/dto";
import type { PutPartInput } from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { notFound } from "../../../common/errors";
import { enqueue } from "../../../db/jobs";
import { withTransaction } from "../../../db/tenant";
import { recordAudit } from "../../audit";
import type { Caller } from "../../auth";
import { boardGone, holdBoard, requireBoard } from "../../boards";
import { announce } from "../../realtime";
import { loadsIn, showing } from "../html";
import { drawScreenImageJob } from "../jobs";
import {
  drawingsOwed,
  insertPart,
  lockPartAt,
  partsOfBoard,
  rewritePart,
  screensIncluding,
  touchScreens,
  type Writing,
} from "../queries";
import { spendSent } from "./budget";
import {
  assertRoomFor,
  assertWithinBounds,
  boundedText,
  judgeOver,
  readHtml,
  requireScreenWriter,
  storeFile,
  tellFolders,
} from "./common";

const partGone = () => notFound("No such part", "PART_NOT_FOUND");

/**
 * A part written whole (Parts): every screen that shows it, by itself or by a
 * component that uses it, has it on its next
 * frame, and the realtime stream names them, so each open board reloads them.
 */
export async function putPart(
  caller: Caller,
  boardId: string,
  name: string,
  input: PutPartInput,
  over?: Writing["over"],
): Promise<PartDTO> {
  const { grant } = caller;
  const { linkId } = await requireScreenWriter(caller, boardId);
  const bytes = boundedText(input.html, SCREEN_LIMITS.partBytes);
  const path = `parts/${name}`;
  const [before] = await partsOfBoard(grant, boardId, [path]);
  await assertRoomFor(grant, bytes.byteLength - (before?.sizeBytes ?? 0));
  await spendSent(caller, bytes.byteLength);
  const stored = await storeFile(grant, "screens.file", bytes, "text/html");
  const using = await withTransaction(async (tx) => {
    const board = await holdBoard(caller, boardId, tx);
    if (!board) throw boardGone();
    // Under the board's lock, which every write of a screen or a part takes: one that names this
    // part since is among them, or its page would be kept with the part as it was.
    const parts = await partsOfBoard(grant, boardId, undefined, tx);
    const using = await screensIncluding(grant, boardId, showing([path], parts), tx);
    const existing = await lockPartAt(grant, boardId, path, tx);
    const held = existing && !existing.archivedAt ? existing : null;
    judgeOver("part", held, stored.sha256, { linkId, base: input.base, over });
    await assertWithinBounds(grant, stored.bytes - (held?.sizeBytes ?? 0), 0, tx);
    const values = {
      fileKey: stored.key,
      fileSha256: stored.sha256,
      sizeBytes: stored.bytes,
      loads: loadsIn(input.html, stored.sha256),
      writtenByAgentLinkId: linkId,
    };
    if (existing) await rewritePart(grant, existing.id, values, tx);
    else await insertPart(grant, { boardId, path, ...values }, tx);
    await recordAudit(
      {
        grant,
        action: "part.written",
        actor: caller.actor,
        targetType: "part",
        targetId: boardId,
        boards: [board],
        metadata: { path, usedBy: using.length },
      },
      tx,
    );
    // Each screen showing it changed: its live frame reloads and its image is drawn again.
    const ids = using.map((screen) => screen.id);
    await touchScreens(grant, ids, tx);
    if (ids.length > 0) {
      // One priority a drawing: the n-th of the burst waits behind n, so a lone write elsewhere is
      // drawn after the burst's first, never behind all of it.
      const owed = await drawingsOwed(grant, boardId, ids, tx);
      await enqueue(
        drawScreenImageJob,
        grant,
        ids.map((screenId) => ({ screenId })),
        tx,
        { priorities: ids.map((_, index) => -(owed + index)) },
      );
    }
    announce(ids.map((id) => ({ grant, action: "screen.changed", targetId: id, boards: [board] })));
    return using;
  });
  await tellFolders(grant, { boardId }, { subject: "part", path, sha256: stored.sha256 });
  return { path, sha256: stored.sha256, usedBy: using.map((screen) => screen.path) };
}

export async function readPartFile(
  caller: Caller,
  boardId: string,
  name: string,
): Promise<ScreenFileDTO & { revision: number }> {
  await requireBoard(caller, boardId, "view");
  const [part] = await partsOfBoard(caller.grant, boardId, [`parts/${name}`]);
  if (!part) throw partGone();
  const html = await readHtml(caller.grant, part.fileKey);
  return { path: part.path, sha256: part.fileSha256, html, revision: part.revision };
}
