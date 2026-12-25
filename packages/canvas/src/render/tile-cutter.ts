import { fetchWithin } from "@app/utils/outbound";
import type { Bounds } from "../geometry/bounds";
import { fontOf, loadFace } from "./faces";
import type { Face } from "./scene";
import type { CutAnswer, CutRequest, WrittenWhole } from "./tile-messages";
import { GUTTER, type Picture } from "./tiles";

const READ_MS = 30_000;
/**
 * Decoded images kept, in bytes: the tiles of one image are asked for together, then never again. A
 * desktop screen's sharp one weighs 20 MB and a view holds half a dozen, whose tiles are asked for in
 * turn, the nearest to its middle first: with less, each would be decoded again for each tile.
 */
const KEPT_BYTES = 192 * 1024 * 1024;
/** And once nothing was cut for a while. */
const RESTING_BYTES = 64 * 1024 * 1024;
const RESTING_MS = 5000;

const decoded = new Map<string, Promise<ImageBitmap>>();
const sizes = new Map<string, number>();
let kept = 0;
let resting: ReturnType<typeof setTimeout> | undefined;

/** An image the view is about to need, decoded before any tile of it is asked for. */
export interface SoonRequest {
  readonly soon: Picture;
}

/** Reads one of a board's images, decoded. */
export type ReadPicture = (picture: Picture) => Promise<ImageBitmap>;

/** An image's file, from its address. */
export function fetchPicture({ url }: Pick<Picture, "url">, init?: RequestInit): Promise<Blob> {
  return fetchWithin(READ_MS, url, init, (response) => {
    if (!response.ok) throw new Error(`An image answered ${response.status}`);
    return response.blob();
  });
}

/** An image, decoded once for all the tiles cut from it; the longest unused gives way. */
function imageOf(picture: Picture, readPicture: ReadPicture): Promise<ImageBitmap> {
  const { url } = picture;
  clearTimeout(resting);
  resting = setTimeout(() => makeRoom(RESTING_BYTES), RESTING_MS);
  const known = decoded.get(url);
  if (known) {
    decoded.delete(url);
    decoded.set(url, known);
    return known;
  }
  const read = readPicture(picture);
  decoded.set(url, read);
  read.then(
    (image) => {
      sizes.set(url, image.width * image.height * 4);
      kept += image.width * image.height * 4;
      makeRoom(KEPT_BYTES, url);
    },
    () => decoded.delete(url),
  );
  return read;
}

/** The longest unused go first, up to `but`, the one just read. */
function makeRoom(bytes: number, but?: string): void {
  for (const url of decoded.keys()) {
    if (kept <= bytes || url === but) break;
    letGo(url);
  }
}

function letGo(url: string): void {
  const size = sizes.get(url);
  // Still being read: it weighs nothing yet.
  if (size === undefined) return;
  // Not closed: a tile may be being cut from it. The collector takes it.
  decoded.delete(url);
  sizes.delete(url);
  kept -= size;
}

/**
 * A canvas kept in memory (`willReadFrequently`), off the GPU that draws the board: a board seen whole
 * asks for hundreds of tiles at once, and as many canvases there held it for half a second.
 */
function canvasOf(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  const ink = canvas.getContext("2d", { willReadFrequently: true });
  if (!ink) throw new Error("The browser gave no 2D canvas to cut a tile on");
  return { canvas, ink };
}

async function cut(
  { of, part, width, height }: CutRequest,
  readPicture: ReadPicture,
): Promise<ImageBitmap> {
  if ("writing" in of) return written(of, part, width, height);
  const image = await imageOf(of, readPicture);
  const { canvas, ink } = canvasOf(width, height);
  ink.imageSmoothingQuality = "high";
  ink.drawImage(
    image,
    part.x * image.width,
    part.y * image.height,
    part.w * image.width,
    part.h * image.height,
    0,
    0,
    width,
    height,
  );
  repeatEdges(ink, part, width, height);
  return canvas.transferToImageBitmap();
}

/** A worker has fonts of its own, which the page's types do not know. */
function hasFonts(scope: object): scope is { readonly fonts: FontFaceSet } {
  return "fonts" in scope;
}
const faces = new Map<string, Promise<unknown>>();

/** A part of a writing: only the words that reach into it are drawn. */
async function written(
  { writing: { size, ink: colour, runs }, w, h }: WrittenWhole,
  part: Bounds,
  width: number,
  height: number,
): Promise<ImageBitmap> {
  const top = part.y * h;
  const bottom = top + part.h * h;
  // A letter's accents and tails stay within its size of the middle of its line.
  const here = runs.filter(({ y }) => y + size > top && y - size < bottom);
  await Promise.all(here.map(({ face }) => faceAt(face)));
  const { canvas, ink } = canvasOf(width, height);
  ink.scale(width / (part.w * w), height / (part.h * h));
  ink.translate(-part.x * w, -top);
  ink.fillStyle = `#${colour.toString(16).padStart(6, "0")}`;
  ink.textBaseline = "middle";
  for (const run of here) {
    ink.font = fontOf(run, size);
    ink.fillText(run.text, run.x, run.y);
    const thick = size / 16;
    if (run.strike) ink.fillRect(run.x, run.y - thick / 2, run.w, thick);
    if (run.link) ink.fillRect(run.x, run.y + size * 0.45, run.w, thick);
  }
  return canvas.transferToImageBitmap();
}

function faceAt(face: Face): Promise<unknown> {
  let loaded = faces.get(face.family);
  if (!loaded) {
    // With none, the browser's own face stands in.
    loaded = hasFonts(self) ? loadFace(face, self.fonts) : Promise.resolve();
    faces.set(face.family, loaded);
  }
  return loaded;
}

/** Fills the gutter past the image's edges, left clear by the cut, with the edges' own texels. */
function repeatEdges(
  ink: OffscreenCanvasRenderingContext2D,
  part: Bounds,
  width: number,
  height: number,
): void {
  const { canvas } = ink;
  const column = (from: number, to: number) =>
    ink.drawImage(canvas, from, 0, GUTTER, height, to, 0, GUTTER, height);
  const row = (from: number, to: number) =>
    ink.drawImage(canvas, 0, from, width, GUTTER, 0, to, width, GUTTER);
  // Columns first: the rows then repeat the corners too.
  if (part.x < 0) column(GUTTER, 0);
  if (part.x + part.w > 1) column(width - 2 * GUTTER, width - GUTTER);
  if (part.y < 0) row(GUTTER, 0);
  if (part.y + part.h > 1) row(height - 2 * GUTTER, height - GUTTER);
}

/** Makes of this worker the one a `PictureSource` asks, its images read by `readPicture`. */
export function cutTiles(readPicture: ReadPicture): void {
  type Heard = CutRequest | (Partial<SoonRequest> & { readonly of?: undefined });
  self.addEventListener("message", ({ data }: MessageEvent<Heard>) => {
    if (!data.of) {
      // One that cannot be read is asked for again with its tiles. The worker may hear more than this.
      if (data.soon) imageOf(data.soon, readPicture).catch(() => undefined);
      return;
    }
    const { id } = data;
    const answer = (image: ImageBitmap | null) => {
      const message: CutAnswer = { id, image };
      self.postMessage(message, { transfer: image ? [image] : [] });
    };
    cut(data, readPicture).then(answer, () => answer(null));
  });
}
