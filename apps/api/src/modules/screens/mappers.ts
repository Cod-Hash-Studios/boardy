import type { PlayScreenDTO, ScreenPlaceDTO } from "@app/types/modules/boards/dto";
import { DRAWN_FAULTS, DRAWN_WARNINGS } from "@app/types/modules/boards/enums";
import type { ExportDTO, ScreenDTO, ScreenImageDTO } from "@app/types/modules/screens/dto";
import type { ImageFailure } from "@app/types/modules/screens/enums";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { boundedScale } from "../../integrations/headless-browser";
import type { ObjectKey } from "../storage";
import { boardFileUrl, exportToken, exportUrl } from "./addresses";
import { faultSentenceOf, SERVED_TAG, sentenceOf } from "./html";
import type { ExportRow, ScreenRow, VersionPlace } from "./queries";

type DrawnSize = "small" | "large" | "thumb" | "sharp";

/** Whether its image shows another content or size than the screen's: a newer one is drawn. */
export function imageStale(row: ScreenRow): boolean {
  return (
    row.imageRevision === null ||
    row.imageRevision < row.contentRevision ||
    row.imageW !== row.w ||
    row.imageH !== row.h
  );
}

/** Why its drawing was given up on, for what it holds now; `null` while one may still come. */
export function failureOf(row: ScreenRow): ImageFailure | null {
  const failure = row.imageFailure;
  return failure?.settled &&
    failure.revision === row.contentRevision &&
    failure.w === row.w &&
    imageStale(row)
    ? failure.reason
    : null;
}

const among =
  <T extends string>(kinds: readonly T[]) =>
  (kind: string): kind is T =>
    (kinds as readonly string[]).includes(kind);

/**
 * The scale a screen's image is drawn at, for its size: 640 or 1280 wide, within the drawing's
 * bounds; the small one, drawn on every far board, within `smallPixels` too, so a tall page's is
 * narrower rather than heavier.
 */
export function imageScale(
  size: "small" | "large" | "thumb",
  w: number,
  h: number,
  /** A page sized by its viewport, its still shown close up: twice its width at least, sharp at 100 % on a 2x screen. */
  sharp = false,
): number {
  // Its thumbnail: `thumbWidth` wide, never larger than the screen itself.
  if (size === "thumb") return boundedScale(w, h, Math.min(1, SCREEN_LIMITS.thumbWidth / w));
  if (size === "large")
    return boundedScale(w, h, Math.max(SCREEN_LIMITS.largeWidth / w, sharp ? 2 : 0));
  const area = Math.sqrt(SCREEN_LIMITS.smallPixels / Math.max(1, w * h));
  return boundedScale(w, h, Math.min(SCREEN_LIMITS.smallWidth / w, area));
}

/**
 * The scale a sharp image of a screen is drawn at: twice its width, within `sharpPixels`; `null`
 * where the large image is as wide, or nearly.
 */
export function sharpScale(w: number, h: number): number | null {
  const scale = Math.min(boundedScale(w, h, 2), Math.sqrt(SCREEN_LIMITS.sharpPixels / (w * h)));
  return scale > imageScale("large", w, h) * 1.1 ? scale : null;
}

/** Whether the sharp image of the drawing it shows is still to be made. */
export function sharpOwed(row: ScreenRow): boolean {
  return (
    row.imageDrawnAt !== null &&
    row.imageSharpAt?.getTime() !== row.imageDrawnAt.getTime() &&
    // Its large image is already as wide (`imageScale`).
    !row.viewportSized &&
    !imageStale(row) &&
    sharpScale(row.w, row.h) !== null
  );
}

/** The sharp image of the drawing a screen shows; `null` where it has none. */
export function sharpKeyOf(
  row: Pick<ScreenRow, "imageSharpKey" | "imageSharpAt" | "imageDrawnAt">,
): ObjectKey | null {
  return row.imageSharpAt?.getTime() === row.imageDrawnAt?.getTime() ? row.imageSharpKey : null;
}

/**
 * Whether its images are stored as lossless WebPs: the drawing it shows is the one recorded so
 * (`screens.imageWebpAt`). PNGs otherwise, an earlier release's, until they are encoded again.
 */
export function inWebp(row: Pick<ScreenRow, "imageDrawnAt" | "imageWebpAt">): boolean {
  return row.imageDrawnAt !== null && row.imageWebpAt?.getTime() === row.imageDrawnAt.getTime();
}

/** Whether what moves in the drawing it shows is still to be looked for. */
export function clipOwed(row: Pick<ScreenRow, "imageDrawnAt" | "clipAt">): boolean {
  return row.imageDrawnAt !== null && row.clipAt?.getTime() !== row.imageDrawnAt.getTime();
}

/** Which drawing a screen shows, by the id of its image's file: a new one each time it is drawn. */
export function drawingOf(row: Pick<ScreenRow, "imageKey">): string | null {
  return row.imageKey?.split("/").at(-1) ?? null;
}

/** What its images are, as their addresses' answers say it and an agent's look announces it. */
export function imageTypeOf(
  row: Pick<ScreenRow, "imageDrawnAt" | "imageWebpAt">,
): "image/webp" | "image/png" {
  return inWebp(row) ? "image/webp" : "image/png";
}

/**
 * A screen's image at a size, as its board's files name it: by what it is stored as. The origin
 * answers either name with what it holds, so an address made before an image was encoded again
 * still shows it.
 */
export function imageFile(
  row: Pick<ScreenRow, "id" | "imageDrawnAt" | "imageWebpAt">,
  size: DrawnSize,
): string {
  // The sharp one was never a PNG.
  return `images/${row.id}/${size}.${size === "sharp" || inWebp(row) ? "webp" : "png"}`;
}

/**
 * The address of a screen's image, under its board's token. `?v=` is the drawing's time, not its
 * content's revision: a resize draws again at the same revision, and a cache would serve the old
 * image stretched.
 */
function imageUrl(token: string, row: ScreenRow, size: DrawnSize): string | null {
  const key = {
    small: row.imageKey,
    large: row.imageLargeKey,
    thumb: row.imageThumbKey,
    sharp: sharpKeyOf(row),
  }[size];
  if (!key || !row.imageDrawnAt) return null;
  return boardFileUrl(token, `${imageFile(row, size)}?v=${row.imageDrawnAt.getTime()}`);
}

/** The address of its clip, the drawing's it shows; `null` where nothing moves. */
function clipUrl(token: string, row: ScreenRow): string | null {
  if (!row.clipKey || !row.clipAt || clipOwed(row)) return null;
  return boardFileUrl(token, `clips/${row.id}.webm?v=${row.clipAt.getTime()}`);
}

/** A screen's live address, its version in it: a write or a part's write gives a new one. */
function screenUrl(token: string, row: ScreenRow): string {
  return boardFileUrl(token, `${row.path}?v=${row.contentRevision}.${SERVED_TAG}`);
}

export function toImage(token: string, row: ScreenRow): ScreenImageDTO {
  return {
    small: imageUrl(token, row, "small"),
    large: imageUrl(token, row, "large"),
    drawnAt: row.imageDrawnAt?.toISOString() ?? null,
    drawing: imageStale(row),
  };
}

export function toPlace(
  token: string,
  row: ScreenRow,
  far: ScreenPlaceDTO["far"] = null,
): ScreenPlaceDTO {
  return {
    id: row.id,
    parentId: row.parentNodeId,
    ...row.held,
    title: row.title,
    x: row.x,
    y: row.y,
    w: row.w,
    h: row.h,
    frameH: row.frameH,
    drawnWarnings: row.drawnWarnings.map((warning) => warning.kind).filter(among(DRAWN_WARNINGS)),
    faults: row.drawnFaults.map((fault) => fault.kind).filter(among(DRAWN_FAULTS)),
    path: row.path,
    url: screenUrl(token, row),
    imageUrl: imageUrl(token, row, "small"),
    thumbUrl: imageUrl(token, row, "thumb"),
    clipUrl: clipUrl(token, row),
    largeUrl: imageUrl(token, row, "large"),
    // A page sized by its viewport has its large image drawn at twice its width.
    sharpUrl: imageUrl(
      token,
      row,
      row.viewportSized && sharpScale(row.w, row.h) !== null ? "large" : "sharp",
    ),
    far,
    stillUrl: row.viewportSized ? imageUrl(token, row, "large") : null,
    imageAt: row.imageDrawnAt?.toISOString() ?? null,
    imageW: row.imageKey ? row.imageW : null,
    writtenAt: row.writtenAt.toISOString(),
    writtenByAgent: row.writtenByAgentLinkId !== null,
    version: row.contentRevision,
    revision: row.revision,
  };
}

/**
 * A screen played as a version held it: `now`, while its file is still that one, lends its image.
 * Its address says which file, so two versions of one are two pages.
 */
export function toPlayThen(
  tokens: { version: string; board: string },
  place: VersionPlace,
  now: ScreenRow | undefined,
): PlayScreenDTO {
  const same = now?.fileSha256 === place.sha256 ? now : undefined;
  return {
    id: place.id,
    title: place.title,
    path: place.path,
    w: place.w,
    h: place.h,
    frameH: place.frameH ?? place.h,
    url: boardFileUrl(tokens.version, `${place.path}?v=${place.sha256.slice(0, 12)}`),
    imageUrl: same ? imageUrl(tokens.board, same, "small") : null,
    clipUrl: null,
    // Its file's own number: a frame loads again for another file alone.
    version: Number.parseInt(place.sha256.slice(0, 12), 16) + 1,
  };
}

export function toPlay(token: string, row: ScreenRow): PlayScreenDTO {
  return {
    id: row.id,
    title: row.title,
    path: row.path,
    w: row.w,
    h: row.h,
    frameH: row.frameH,
    url: screenUrl(token, row),
    imageUrl: imageUrl(token, row, "small"),
    clipUrl: clipUrl(token, row),
    version: row.contentRevision,
  };
}

export function toScreen(token: string, row: ScreenRow, missingParts: string[]): ScreenDTO {
  return {
    id: row.id,
    boardId: row.boardId,
    pageId: row.pageId,
    parentId: row.parentNodeId,
    path: row.path,
    title: row.title,
    sha256: row.fileSha256,
    size: row.sizeBytes,
    x: row.x,
    y: row.y,
    w: row.w,
    h: row.h,
    url: screenUrl(token, row),
    image: toImage(token, row),
    warnings: [
      ...[...row.warnings, ...row.drawnWarnings].map(sentenceOf),
      ...row.drawnFaults.map(faultSentenceOf),
    ],
    missingParts,
    writtenAt: row.writtenAt.toISOString(),
    writtenByAgent: row.writtenByAgentLinkId !== null,
    version: row.contentRevision,
    revision: row.revision,
  };
}

const EXTENSIONS = {
  "image/png": "png",
  "application/pdf": "pdf",
  "application/zip": "zip",
} as const;

/** An export's file, named after what it holds (`./service/exports.ts`, `exportName`). */
export function toExport(organizationId: string, row: ExportRow, name = "boardy"): ExportDTO {
  const ready = row.status === "ready" && row.fileKey && row.expiresAt;
  const extension =
    EXTENSIONS[(row.mediaType ?? "application/zip") as keyof typeof EXTENSIONS] ?? "zip";
  return {
    id: row.id,
    boardId: row.boardId,
    kind: row.kind,
    status: row.status,
    failure: row.failure,
    url: ready
      ? exportUrl(
          exportToken({
            organizationId,
            exportId: row.id,
            expires: Math.floor((row.expiresAt as Date).getTime() / 1000),
          }),
          `${name}.${extension}`,
        )
      : null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    revision: row.revision,
  };
}
