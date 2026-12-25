import { DRAWN_FAULTS } from "../boards/enums";

/** What an export makes (Exports). */
export const EXPORT_KINDS = ["png", "pdf", "archive"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

export const EXPORT_STATUS = ["pending", "ready", "failed"] as const;
export type ExportStatus = (typeof EXPORT_STATUS)[number];

/** Why an export failed: past its memory's bound (`SCREEN_LIMITS.exportBytes`), or its job gave up. */
export const EXPORT_FAILURES = ["too_large", "error"] as const;
export type ExportFailure = (typeof EXPORT_FAILURES)[number];

/** A screen's image from afar: 640 or 1280 pixels wide. */
export const IMAGE_SIZES = ["small", "large"] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];

/** Whether an image asked for is drawn, or being drawn. */
export const IMAGE_STATUS = ["ready", "drawing"] as const;

/** Why a screen's drawing was given up on: its page never finished loading, or the browser failed on it. */
export const IMAGE_FAILURES = ["timeout", "error"] as const;
export type ImageFailure = (typeof IMAGE_FAILURES)[number];

/** What does not hold in a screen (BRD-66): what its drawing found, and a link to no screen of its board. */
export const SCREEN_FAULTS = [...DRAWN_FAULTS, "link_broken"] as const;

/** What an element of a screen is to a person, worded by who shows it. */
export const ELEMENT_KINDS = [
  "title",
  "text",
  "button",
  "link",
  "image",
  "video",
  "field",
  "list",
  "item",
  "table",
  "navigation",
  "header",
  "footer",
  "form",
  "section",
  "part",
  "block",
] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];

/** What a person sets of an element's look from the board, in its inline style (BRD-57). */
export const STYLE_PROPERTIES = [
  "color",
  "background-color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "width",
  "height",
  "display",
  "flex-direction",
  "flex-wrap",
  "justify-content",
  "align-items",
  "gap",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-radius",
  "object-fit",
  "object-position",
] as const;
export type StyleProperty = (typeof STYLE_PROPERTIES)[number];

/** What a project's asset may be, by its name's end: an image a screen shows, a font it loads, a 3D model, a video. */
export const ASSET_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  glb: "model/gltf-binary",
  // Sent by an upload address alone, in raw bytes (`GET /api/v1/projects/{id}/upload-address`).
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
} as const;

/** What an image placed on a board may be (BRD-06): no SVG, which would run as a page. */
export const BOARD_FILE_MEDIA_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

/** A video placed on a board, sent in parts (`POST /api/v1/boards/{id}/videos`): MP4, WebM, QuickTime. */
export const BOARD_VIDEO_MEDIA_TYPES = ["video/mp4", "video/webm", "video/quicktime"] as const;
