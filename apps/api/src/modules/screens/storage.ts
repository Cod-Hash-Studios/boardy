import {
  ASSET_TYPES,
  BOARD_FILE_MEDIA_TYPES,
  BOARD_VIDEO_MEDIA_TYPES,
} from "@app/types/modules/screens/enums";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import type { StorageRule } from "../storage";

const MB = 1024 * 1024;

/** Listed by `STORAGE_RULES`. A screen's and a part's HTML share a purpose; their bounds are the service's. */
export const SCREENS_STORAGE = {
  "screens.file": { maxBytes: SCREEN_LIMITS.htmlBytes, mediaTypes: ["text/html"] },
  "screens.variables": { maxBytes: SCREEN_LIMITS.variablesBytes, mediaTypes: ["text/css"] },
  // What the worker draws, a PNG, and a board's preview as a browser's canvas encodes it (PRJ-08).
  "screens.image": { maxBytes: 20 * MB, mediaTypes: ["image/png", "image/webp", "image/jpeg"] },
  // What moves in a screen, recorded by the worker (PRO-13).
  "screens.clip": { maxBytes: SCREEN_LIMITS.clip.bytes, mediaTypes: ["video/webm"] },
  // Sent in base64 (10 MB), or in raw bytes to an upload address, a video among them (200 MB).
  "screens.asset": { maxBytes: SCREEN_LIMITS.videoBytes, mediaTypes: Object.values(ASSET_TYPES) },
  // An image placed on a board, sent whole (10 MB), or a video, sent in parts (BRD-06).
  "screens.board-file": {
    maxBytes: SCREEN_LIMITS.videoBytes,
    mediaTypes: [...BOARD_FILE_MEDIA_TYPES, ...BOARD_VIDEO_MEDIA_TYPES],
  },
  // A board's archive: every screen, part, asset and font it loads, which the bounds keep under 5 GB.
  "screens.export": {
    maxBytes: 1024 * MB,
    mediaTypes: ["image/png", "application/pdf", "application/zip"],
  },
} as const satisfies Record<string, StorageRule>;
