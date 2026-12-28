"use client";

import { ApiRequestError } from "@app/data/api-client";
import { useUploadBoardFile, useUploadBoardVideo } from "@app/data/modules/screens/hooks";
import type { BoardObject } from "@app/types/modules/boards/dto";
import { BOARD_VIDEO_MEDIA_TYPES } from "@app/types/modules/screens/enums";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useErrorMessage } from "@/hooks/use-error-message";
import { sayFull, useFullOrganization } from "@/stores/full-organization";
import type { PageStore } from "../engine/page-store";

/** What a board takes as an image (`POST /api/v1/boards/{id}/files`), said before it is sent. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

/** What it takes as a video (`/api/v1/boards/{id}/videos`): MP4, WebM, QuickTime. */
export const VIDEO_TYPES = BOARD_VIDEO_MEDIA_TYPES;

const isVideo = ({ type }: File) => (VIDEO_TYPES as readonly string[]).includes(type);

/** A drawing in SVG, which the API keeps none of: what is sent is the picture this browser makes of it. */
export const SVG_TYPE = "image/svg+xml";

/** A small one is made larger than it says, sharp well past its placed size. */
const SVG_SCALE = 8;

/** An image is placed at its own proportions, its longer side brought down to this. */
export const IMAGE_MAX_SIDE = 640;

/** What is drawn here is this wide at most, a video's first frame: sharp well past its placed size. */
const DRAWN_MAX_SIDE = 1920;

/** Between two images placed at once. */
const GAP = 24;

/** Sent side by side: twenty images take seconds, and the person's other writes still pass. */
const AT_ONCE = 3;

/** How long a failure stays said. */
const FAILURE_MS = 6400;

/** An image's own size, or null for a file no browser decodes as one. */
export async function sizeOf(file: Blob): Promise<{ w: number; h: number } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const size = sizeAt(bitmap.width, bitmap.height);
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

/** An image as it is first laid: at its own proportions, its longer side brought down. */
export function sizeAt(width: number, height: number): { w: number; h: number } {
  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(width, height, 1));
  return { w: Math.round(width * scale), h: Math.round(height * scale) };
}

interface Size {
  w: number;
  h: number;
}

/** Where each goes, in rows as wide as they are many, their middle on `at`. */
export function rowsAround(sizes: readonly Size[], at: { x: number; y: number }) {
  const across = Math.ceil(Math.sqrt(sizes.length));
  const boxes: (Size & { x: number; y: number })[] = [];
  let width = 0;
  let y = 0;
  for (let first = 0; first < sizes.length; first += across) {
    const row = sizes.slice(first, first + across);
    let x = 0;
    for (const size of row) {
      boxes.push({ ...size, x, y });
      x += size.w + GAP;
    }
    width = Math.max(width, x - GAP);
    y += Math.max(...row.map(({ h }) => h)) + GAP;
  }
  const corner = { x: at.x - width / 2, y: at.y - (y - GAP) / 2 };
  return boxes.map((box) => ({
    ...box,
    x: Math.round(corner.x + box.x),
    y: Math.round(corner.y + box.y),
  }));
}

/** What this browser shows, as a file `scale` times its size. */
function drawn(
  source: CanvasImageSource,
  { width, height, scale }: { width: number; height: number; scale: number },
  type: "image/webp" | "image/png",
): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.86));
}

/** An SVG as an image, and its size; null for one this browser does not read. It runs nothing of it. */
async function pictureOf(svg: Blob): Promise<{ file: Blob; size: Size } | null> {
  const url = URL.createObjectURL(svg);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) return null;
    const scale = Math.min(SVG_SCALE, DRAWN_MAX_SIDE / Math.max(width, height));
    const file = await drawn(image, { width, height, scale }, "image/png");
    return file && { file, size: sizeAt(width, height) };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A video's first frame, as a WebP, and its size, read by this browser: null for one it cannot play,
 * which it could not show either.
 */
async function firstFrameOf(file: Blob): Promise<{ poster: Blob; w: number; h: number } | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  try {
    await new Promise<void>((resolve, reject) => {
      video.addEventListener("loadeddata", () => resolve(), { once: true });
      video.addEventListener("error", () => reject(new Error("unreadable")), { once: true });
      video.src = url;
    });
    // The very first frame is often black: a tenth of a second in, as players show it, when the
    // video lasts that long; a seek that never ends leaves the frame it stands on.
    const at = Math.min(0.1, (video.duration || 0) / 2);
    if (at > 0)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 3000);
        video.addEventListener(
          "seeked",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        video.currentTime = at;
      });
    const { videoWidth: width, videoHeight: height } = video;
    if (!width || !height) return null;
    const scale = Math.min(1, DRAWN_MAX_SIDE / Math.max(width, height));
    const poster = await drawn(video, { width, height, scale }, "image/webp");
    return poster ? { poster, ...sizeAt(width, height) } : null;
  } catch {
    return null;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

type Placed = Size & { object: BoardObject };

/**
 * BRD-06: images sent first, then placed together by the page's batch as objects, in rows centred
 * where they were dropped: one step to undo. A video is placed the same way, as its first frame, the
 * video it plays named beside it, sent in parts with its progress said. Each failure says what
 * happened: too large, a type refused, a video this browser cannot read, the organization's bounds
 * reached; a type or a size the route refuses is said before anything is sent. One file refused
 * leaves the others placed. An SVG is placed as the picture made of it here.
 */
export function usePlaceImage(boardId: string, store: PageStore) {
  const upload = useUploadBoardFile();
  const uploadVideo = useUploadBoardVideo();
  const errorMessage = useErrorMessage("screens.errors");
  const t = useTranslations("screens.errors");
  const said = useTranslations("boards.board");
  const [failure, setFailure] = useState<string | null>(null);
  /** The files asked for and those answered, until every one is; `null` while none is sent. */
  const [batch, setBatch] = useState<{ done: number; count: number } | null>(null);
  /** The share of a video sent, from 0 to 1, while one is sent. */
  const [videoSent, setVideoSent] = useState<number | null>(null);

  useEffect(() => {
    if (!failure) return;
    const timer = setTimeout(() => setFailure(null), FAILURE_MS);
    return () => clearTimeout(timer);
  }, [failure]);

  /** A video sent, or why it was not, in a sentence. */
  const sendVideo = async (file: File): Promise<Placed | string> => {
    if (file.size > SCREEN_LIMITS.videoBytes) return said("video.tooLarge");
    const frame = await firstFrameOf(file);
    if (!frame) return said("video.unreadable");
    setVideoSent(0);
    try {
      const poster = await upload.mutateAsync({ boardId, file: frame.poster });
      const { fileKey, url } = await uploadVideo.mutateAsync({
        boardId,
        file,
        progress: setVideoSent,
      });
      const { w, h } = frame;
      const video = { fileKey, url };
      return { object: { kind: "image", fileKey: poster.fileKey, url: poster.url, video }, w, h };
    } catch (error) {
      sayFull(error);
      if (error instanceof ApiRequestError && error.code === "CONFLICT")
        return said("video.failed");
      return error instanceof ApiRequestError && error.code === "FILE_TOO_LARGE"
        ? said("video.tooLarge")
        : errorMessage(error);
    } finally {
      setVideoSent(null);
    }
  };

  const send = async (file: File): Promise<Placed | string> => {
    if (isVideo(file)) return sendVideo(file);
    const isDrawing = file.type === SVG_TYPE;
    if (!isDrawing && !(IMAGE_TYPES as readonly string[]).includes(file.type))
      return t("FILE_TYPE_REFUSED");
    if (file.size > SCREEN_LIMITS.fileBytes) return t("FILE_TOO_LARGE");
    const picture = isDrawing ? await pictureOf(file) : { file, size: await sizeOf(file) };
    if (!picture?.size) return t("FILE_TYPE_REFUSED");
    try {
      const { fileKey, url } = await upload.mutateAsync({ boardId, file: picture.file });
      return { object: { kind: "image", fileKey, url }, ...picture.size };
    } catch (error) {
      sayFull(error);
      return errorMessage(error);
    }
  };

  const place = async (files: readonly File[], at: { x: number; y: number }): Promise<void> => {
    setFailure(null);
    setBatch((now) => ({ done: now?.done ?? 0, count: (now?.count ?? 0) + files.length }));
    const answers: (Placed | string)[] = [];
    const lane = async (waiting: Iterable<[number, File]>) => {
      for (const [index, file] of waiting) {
        answers[index] = await send(file);
        setBatch((now) =>
          !now || now.done + 1 === now.count ? null : { ...now, done: now.done + 1 },
        );
      }
    };
    const all = [...files.entries()];
    // Taken from one iterator, each image goes to the first lane free; videos follow one another.
    const images = all.filter(([, file]) => !isVideo(file)).values();
    const videos = all.filter(([, file]) => isVideo(file));
    await Promise.all([...Array.from({ length: AT_ONCE }, () => lane(images)), lane(videos)]);
    const sent = answers.filter((answer) => typeof answer !== "string");
    const boxes = rowsAround(sent, at);
    if (sent.length > 0)
      store.apply(
        sent.map(({ object }, index) => ({
          type: "node.create",
          node: {
            id: crypto.randomUUID(),
            kind: "object",
            parentId: null,
            name: "",
            ...(boxes[index] as (typeof boxes)[number]),
            object,
          },
        })),
      );
    const refused = answers.filter((answer) => typeof answer === "string");
    const [why] = refused;
    if (why)
      setFailure(
        files.length === 1 ? why : said("filesRefused", { count: refused.length, reason: why }),
      );
  };

  const boundsReached = () => {
    setFailure(t("ORGANIZATION_BOUNDS_REACHED"));
    useFullOrganization.getState().refuse();
  };

  return {
    place,
    failure,
    /** The images being sent, or null while none is or while a video says its own progress. */
    sending: videoSent === null ? batch : null,
    /** The share of a video sent, or null while none is. */
    videoSent,
    boundsReached,
  };
}
