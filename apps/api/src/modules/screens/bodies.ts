import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import type { AppError } from "../../common/errors";
import { tooLarge } from "./service/common";

const MB = 1024 * 1024;

/**
 * The routes whose bodies pass `BODY_LIMIT_BYTES`, each with its own ceiling: a screen's HTML (2 MB,
 * JSON-escaped), a part's, a variables sheet, a file in base64 (10 MB and a third). The service bounds
 * the bytes themselves; this only lets them in. A body past its ceiling is refused as the file it
 * carries, too large, its bound named (`bound`), as the service would; one that carries no file is
 * refused as any body is.
 */
const LARGE_BODIES: readonly { method: string; path: RegExp; bytes: number; bound?: number }[] = [
  // The places of a thousand things sent to another page (`boards`, BRD-72).
  {
    method: "POST",
    path: /^\/api\/v1\/pages\/[^/]+\/sent-things$/,
    bytes: MB / 4,
  },
  {
    method: "PUT",
    path: /^\/api\/v1\/boards\/[^/]+\/screens\/[^/]+$/,
    bytes: 5 * MB,
    bound: SCREEN_LIMITS.htmlBytes,
  },
  // A change taken back carries what it removed: most of the file, at worst.
  {
    method: "POST",
    path: /^\/api\/v1\/boards\/[^/]+\/screens\/[^/]+\/edits\/undo$/,
    bytes: 5 * MB,
    bound: SCREEN_LIMITS.htmlBytes,
  },
  // The connector's `write` carries a screen's HTML in its message and its `upload` a file in
  // base64 (`src/mcp/`): let in as the largest of their own routes lets it, then bounded by each.
  {
    method: "POST",
    path: /^\/api\/mcp$/,
    bytes: 14 * MB,
    bound: SCREEN_LIMITS.fileBytes,
  },
  // A proposal may bring its screens' whole files (`proposals`).
  {
    method: "POST",
    path: /^\/api\/v1\/boards\/[^/]+\/proposals$/,
    bytes: 14 * MB,
    bound: SCREEN_LIMITS.htmlBytes,
  },
  {
    method: "PUT",
    path: /^\/api\/v1\/proposals\/[^/]+$/,
    bytes: 14 * MB,
    bound: SCREEN_LIMITS.htmlBytes,
  },
  {
    method: "PUT",
    path: /^\/api\/v1\/boards\/[^/]+\/parts\/[^/]+$/,
    bytes: 2 * MB,
    bound: SCREEN_LIMITS.partBytes,
  },
  {
    method: "PUT",
    path: /^\/api\/v1\/projects\/[^/]+\/variables$/,
    bytes: 1 * MB,
    bound: SCREEN_LIMITS.variablesBytes,
  },
  // A file of tokens is most often larger than the sheet it gives them to (`design`).
  {
    method: "POST",
    path: /^\/api\/v1\/boards\/[^/]+\/design-tokens\/imports$/,
    bytes: 2 * MB,
    bound: DESIGN_LIMITS.importBytes,
  },
  {
    method: "PUT",
    path: /^\/api\/v1\/projects\/[^/]+\/assets\/[^/]+$/,
    bytes: 14 * MB,
    bound: SCREEN_LIMITS.fileBytes,
  },
  {
    method: "POST",
    path: /^\/api\/v1\/boards\/[^/]+\/files$/,
    bytes: 14 * MB,
    bound: SCREEN_LIMITS.fileBytes,
  },
  // A video's part, 8 MiB in base64 and the upload's name; its first begins it.
  {
    method: "POST",
    path: /^\/api\/v1\/boards\/[^/]+\/videos$/,
    bytes: 12 * MB,
    bound: SCREEN_LIMITS.videoPartBytes,
  },
  {
    method: "PUT",
    path: /^\/api\/v1\/boards\/[^/]+\/videos$/,
    bytes: 12 * MB,
    bound: SCREEN_LIMITS.videoPartBytes,
  },
  {
    method: "PUT",
    path: /^\/api\/v1\/boards\/[^/]+\/preview$/,
    bytes: 1 * MB,
    bound: SCREEN_LIMITS.previewBytes,
  },
];

/**
 * The largest body a request sends, the server's ceiling: a video's raw bytes to an upload address
 * of the screens' origin, read as a stream (`receiveAsset`). The API's own routes keep their
 * ceilings above, which its body limit holds them to.
 */
export const LARGEST_BODY_BYTES = Math.max(
  SCREEN_LIMITS.videoBytes + MB,
  ...LARGE_BODIES.map((body) => body.bytes),
);

/** The body a request may send and the refusal past it, `null` for the API's default. */
export function largeBodyOf(
  method: string,
  path: string,
): { bytes: number; refusal: (() => AppError) | null } | null {
  const body = LARGE_BODIES.find((one) => one.method === method && one.path.test(path));
  if (!body) return null;
  const { bytes, bound } = body;
  return { bytes, refusal: bound === undefined ? null : () => tooLarge(bound) };
}
