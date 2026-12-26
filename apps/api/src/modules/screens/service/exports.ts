import type {
  BoardPreviewDTO,
  BoundsDTO,
  ExportDTO,
  ImageDTO,
} from "@app/types/modules/screens/dto";
import type { CreateExportInput, SectionImageQuery } from "@app/types/modules/screens/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { AppError, forbidden, notFound } from "../../../common/errors";
import { env } from "../../../config/env";
import { enqueue } from "../../../db/jobs";
import { type Grant, withTransaction } from "../../../db/tenant";
import { recordAudit } from "../../audit";
import type { Caller } from "../../auth";
import { findBoard, findNode, findPage, pageGone, requireBoard } from "../../boards";
import { boardFileUrl } from "../addresses";
import { drawFirst, drawSectionImageJob, exportBoardJob } from "../jobs";
import { failureOf, imageStale, toExport } from "../mappers";
import {
  boundsOf,
  countPendingExports,
  type ExportRow,
  findExport,
  findScreen,
  findSectionImage,
  insertExport,
  previewsOf,
  screensById,
  screensOfPages,
} from "../queries";
import { screensOfSection, sectionDigest } from "../work-layouts";
import { isUnbounded, onceDrawn, screenGone, tokenOf } from "./common";

const exportGone = () => notFound("No such export", "EXPORT_NOT_FOUND");
const sectionGone = () => notFound("No such section", "SECTION_NOT_FOUND");

/** A live zone or section of one of the board's pages, with what it holds. */
async function requireSection(grant: Grant, boardId: string, sectionId: string) {
  const found = await screensOfSection(grant, sectionId);
  const page = found ? await findPage(grant, found.section.pageId) : null;
  if (!found || !page || page.archivedAt || page.boardId !== boardId) throw sectionGone();
  return found;
}

/** A PDF of more screens than an export takes is refused before its job. */
function tooMany(screens: number): void {
  if (screens > SCREEN_LIMITS.exportScreens) {
    throw new AppError(
      `A PDF takes ${SCREEN_LIMITS.exportScreens} screens at most; this one holds ${screens}`,
      "EXPORT_TOO_LARGE",
    );
  }
}

/** What a file's name may not hold on a disk: a path's separators, a reserved sign. */
const UNSAFE = /[\\/:*?"<>|]/g;

/** A control character, which no disk shows: below a space, or DEL. */
const isControl = (sign: string) => sign.charCodeAt(0) < 0x20 || sign.charCodeAt(0) === 0x7f;

/** A name a person reads, safe on every disk: its unsafe signs dashed, its spaces folded, cut to 120. */
export function fileNameOf(text: string): string {
  const safe = [...text]
    .map((sign) => (isControl(sign) ? "-" : sign))
    .join("")
    .replace(UNSAFE, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 120)
    .trim();
  return safe || "boardy";
}

/**
 * An export's file named after what it holds: `<tableau> · <écran>.png`, `<tableau> · écrans.zip`,
 * `<tableau> · <page or section>.pdf`, `<tableau>.zip`, read when its address is answered.
 */
async function exportName(grant: Grant, row: ExportRow): Promise<string> {
  const board = (await findBoard(grant, row.boardId))?.name ?? "boardy";
  const request = row.request;
  let what: string | null = null;
  if (request.kind === "png")
    what =
      request.screens.length === 1
        ? ((await findScreen(grant, request.screens[0] ?? ""))?.title ?? null)
        : "écrans";
  else if (request.kind === "pdf")
    what =
      "page" in request
        ? ((await findPage(grant, request.page))?.name ?? null)
        : ((await findNode(grant, request.section))?.name ?? null);
  return fileNameOf(what ? `${board} · ${what}` : board);
}

/** An export asked: drawn by its job, its address answered by `GET /api/v1/exports/{id}` once ready. */
export async function createExport(
  caller: Caller,
  boardId: string,
  input: CreateExportInput,
): Promise<ExportDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "view");
  if (input.kind === "pdf" && "section" in input) {
    tooMany((await requireSection(grant, boardId, input.section)).screens.length);
  }
  if (input.kind === "pdf" && "page" in input) {
    const page = await findPage(grant, input.page);
    if (!page || page.archivedAt || page.boardId !== boardId) throw pageGone();
    tooMany((await screensOfPages(grant, [page.id])).length);
  }
  if (input.kind === "png") {
    // Another board's is as one gone: the export's name would say its title.
    const shown = (await screensById(grant, input.screens)).filter(
      (screen) => screen.boardId === boardId,
    );
    if (shown.length < new Set(input.screens).size) throw screenGone();
  }
  const row = await withTransaction(async (tx) => {
    // A bound, not a quota: two asks at once on the last place may both pass it.
    if ((await countPendingExports(grant, caller.user.id, tx)) >= SCREEN_LIMITS.pendingExports) {
      throw forbidden(
        `You wait on ${SCREEN_LIMITS.pendingExports} exports already`,
        "EXPORT_LIMIT_REACHED",
      );
    }
    const made = await insertExport(
      grant,
      { boardId, requestedBy: caller.user.id, kind: input.kind, request: input },
      tx,
    );
    await enqueue(exportBoardJob, grant, [{ exportId: made.id }], tx);
    await recordAudit(
      {
        grant,
        action: "export.requested",
        actor: caller.actor,
        targetType: "export",
        targetId: made.id,
        boards: [board],
        metadata: { kind: input.kind },
      },
      tx,
    );
    return made;
  });
  return toExport(grant.organizationId, row, await exportName(grant, row));
}

/** Its maker's alone, while its 24 hours last. */
export async function getExport(caller: Caller, id: string): Promise<ExportDTO> {
  const row = await findExport(caller.grant, id);
  if (!row || row.requestedBy !== caller.user.id) throw exportGone();
  await requireBoard(caller, row.boardId, "view", exportGone);
  return toExport(caller.grant.organizationId, row, await exportName(caller.grant, row));
}

/** The beta's bounds, as the organization stands against them. */
export async function readBounds(caller: Caller): Promise<BoundsDTO> {
  const [held, unbounded] = await Promise.all([boundsOf(caller.grant), isUnbounded(caller.grant)]);
  return {
    screens: held.screens,
    bytes: held.bytes,
    limitScreens: SCREEN_LIMITS.boundScreens,
    limitBytes: SCREEN_LIMITS.boundBytes,
    unbounded,
    phone: env.BOUNDS_PHONE ?? null,
  };
}

/** The same, for who may write on the board: the room its organization has left for what they send. */
export async function boardRoom(caller: Caller, boardId: string): Promise<BoundsDTO> {
  await requireBoard(caller, boardId, "edit");
  return readBounds(caller);
}

/** PRJ-08: the board's preview, signed; 404 while none is drawn. */
export async function boardPreview(caller: Caller, boardId: string): Promise<BoardPreviewDTO> {
  const { board } = await requireBoard(caller, boardId, "view");
  const [preview] = await previewsOf(caller.grant, [boardId]);
  if (!preview) throw notFound("No preview yet", "PREVIEW_NOT_FOUND");
  return {
    url: boardFileUrl(tokenOf(caller.grant, board), `preview.png?v=${preview.drawnAt.getTime()}`),
    drawnAt: preview.drawnAt.toISOString(),
  };
}

/**
 * A section's image, its screens' images laid out as on its page: its address once drawn for what
 * the section holds now, `drawing` meanwhile, its job asked.
 */
export const sectionImage = (
  caller: Caller,
  boardId: string,
  sectionId: string,
  query: SectionImageQuery,
): Promise<ImageDTO> =>
  onceDrawn(caller.grant, query, async (isAwaited) => {
    const { grant } = caller;
    const { board } = await requireBoard(caller, boardId, "view");
    const found = await requireSection(grant, boardId, sectionId);
    const held = await findSectionImage(grant, sectionId);
    const drawn = held?.digest === sectionDigest(found) ? held : null;
    if (!drawn) {
      await withTransaction((tx) =>
        enqueue(drawSectionImageJob, grant, [{ nodeId: sectionId }], tx),
      );
    }
    // A screen given up on is no wait: the section shows it as it last was.
    const failed = found.screens.filter((screen) => failureOf(screen) !== null);
    const owed = found.screens.filter((screen) => imageStale(screen) && !failed.includes(screen));
    if (isAwaited)
      await drawFirst(
        grant,
        owed.map((screen) => screen.id),
      );
    return {
      key: drawn?.imageKey ?? null,
      waiting: !drawn || owed.length > 0,
      image: {
        status: drawn ? "ready" : "drawing",
        url: drawn
          ? boardFileUrl(
              tokenOf(grant, board),
              `sections/${sectionId}.png?v=${drawn.drawnAt.getTime()}`,
            )
          : null,
        width: drawn?.width ?? null,
        drawnAt: drawn?.drawnAt.toISOString() ?? null,
        warnings: [],
        faults: [],
        owed: owed.map((screen) => screen.path),
        failure: null,
        failed: failed.map((screen) => screen.path),
        // A section's image is a PNG, drawn when an agent asks for it and read by no board.
        mediaType: drawn ? "image/png" : null,
      },
    };
  });
