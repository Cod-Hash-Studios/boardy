import { type Bounds, enclosing, middleOf } from "../geometry/bounds";
import { turned } from "../geometry/geometry";
import type { Writing } from "./scene";

/**
 * A screen's image is drawn from tiles cut at several levels, each twice as dense as the one below:
 * level `n` holds `2 ** n` texels per board pixel. The level drawn is the first at least as dense as
 * the screen of the device, so an image is never stretched and never shrunk by more than two, which
 * plain bilinear sampling draws without shimmer and without mipmaps.
 */

/** A sheet's side, in texels: every GPU of the last ten years holds one. */
export const SHEET_SIDE = 2048;
/** A tile's texels past its own part, on each side: the neighbour's, or its own edge's again. */
export const GUTTER = 1;
/** The largest part of a level one tile holds, so that four tiles and their gutters fill a sheet's side. */
export const TILE_SIDE = SHEET_SIDE / 4 - 2 * GUTTER;
/** The first level a screen in view asks for: its longer side at most this many texels. */
const ROOT_SIDE = 64;
/** Words are drawn at the level asked for: sharp up to 400 % on a screen four times as dense. */
const DEEPEST_WRITING = 4;

/** One of the images the server keeps of a screen, whole, by its width. */
export interface Picture {
  readonly url: string;
  readonly width: number;
}

/** A screen's place on the board, and the images it is drawn from. */
export interface Still extends Bounds {
  readonly id: string;
  /** Changes with what the images show: tiles of another version are never drawn. */
  readonly version: string;
  /** None until its first drawing, and none for words. */
  readonly pictures: readonly Picture[];
  /** Words, drawn in place of a picture. */
  readonly writing?: Writing;
  /** Degrees, clockwise, about its middle; `x`, `y`, `w` and `h` are its own unturned. */
  readonly angle?: number;
}

/** A level cut in tiles: its size, how many tiles across and down. */
export interface Level {
  readonly level: number;
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
}

/** What a tile asks its image for: a part of the whole image, drawn at a size. */
export interface TileRequest {
  readonly still: Still;
  /**
   * The part, as fractions of the image. At the image's edges it runs past it by the gutter, where
   * the edge's own texels are repeated.
   */
  readonly part: Bounds;
  readonly width: number;
  readonly height: number;
  /** The width the whole image has at the tile's level, for choosing which picture to read. */
  readonly imageWidth: number;
}

/** The first level with a texel for each device pixel, where a board pixel is `density` of them. */
export function sharpLevel(density: number): number {
  return Math.ceil(Math.log2(density) - 1e-9);
}

/** The densest level worth drawing: the first to hold all the widest picture has. */
export function deepestLevel(still: Still): number {
  if (still.writing) return DEEPEST_WRITING;
  let widest = 1;
  for (const picture of still.pictures) widest = Math.max(widest, picture.width);
  return sharpLevel(widest / still.w);
}

/** The level small enough to come first, whatever the zoom: something to show at once. */
export function rootLevel(still: Still): number {
  const level = Math.floor(Math.log2(ROOT_SIDE / Math.max(still.w, still.h)));
  return Math.min(level, deepestLevel(still));
}

/** The level a screen is drawn at when the view shows `density` device pixels per board pixel. */
export function wantedLevel(still: Still, density: number): number {
  const sharp = sharpLevel(density);
  // Often smaller than a first image: shrunk from one, thin letters would break up.
  if (still.writing) return Math.min(sharp, DEEPEST_WRITING);
  return Math.max(rootLevel(still), Math.min(sharp, deepestLevel(still)));
}

export function levelOf(still: Still, level: number): Level {
  let density = 2 ** level;
  // The deepest level is the widest picture itself, texel for texel, never stretched to a power of two.
  if (!still.writing && level >= deepestLevel(still)) {
    const widest = Math.max(1, ...still.pictures.map((picture) => picture.width));
    density = Math.min(density, widest / still.w);
  }
  const width = Math.max(1, Math.round(still.w * density));
  const height = Math.max(1, Math.round(still.h * density));
  return {
    level,
    width,
    height,
    columns: Math.ceil(width / TILE_SIDE),
    rows: Math.ceil(height / TILE_SIDE),
  };
}

/** A tile's own part of its level, in texels, its gutter left out. */
function texelsOf(level: Level, column: number, row: number): Bounds {
  const x = column * TILE_SIDE;
  const y = row * TILE_SIDE;
  return {
    x,
    y,
    w: Math.min(TILE_SIDE, level.width - x),
    h: Math.min(TILE_SIDE, level.height - y),
  };
}

/**
 * What is drawn of a tile, in its own texels, and where on the board. Half its gutter is drawn
 * over a neighbour, so that no pixel falls between the two: the other half would be mixed by the GPU
 * with the next tile of the sheet. None is drawn past the image's edge, where a coarse level's texel
 * is tens of board pixels wide.
 */
export function placeOf(
  still: Still,
  level: Level,
  column: number,
  row: number,
): { drawn: Bounds; on: Bounds } {
  const texels = texelsOf(level, column, row);
  const left = Math.max(0, texels.x - GUTTER / 2);
  const top = Math.max(0, texels.y - GUTTER / 2);
  const w = Math.min(level.width, texels.x + texels.w + GUTTER / 2) - left;
  const h = Math.min(level.height, texels.y + texels.h + GUTTER / 2) - top;
  const across = still.w / level.width;
  const down = still.h / level.height;
  return {
    drawn: { x: left - texels.x + GUTTER, y: top - texels.y + GUTTER, w, h },
    on: { x: still.x + left * across, y: still.y + top * down, w: w * across, h: h * down },
  };
}

export function requestOf(still: Still, level: Level, column: number, row: number): TileRequest {
  const texels = texelsOf(level, column, row);
  const width = texels.w + 2 * GUTTER;
  const height = texels.h + 2 * GUTTER;
  return {
    still,
    part: {
      x: (texels.x - GUTTER) / level.width,
      y: (texels.y - GUTTER) / level.height,
      w: width / level.width,
      h: height / level.height,
    },
    width,
    height,
    imageWidth: level.width,
  };
}

/** The tiles of a level the box `seen` meets, as inclusive bounds; `null` when it meets none. */
export function tilesIn(
  still: Still,
  level: Level,
  view: Bounds,
): { left: number; right: number; top: number; bottom: number } | null {
  const seen = still.angle ? boxOf(view, -still.angle, still) : view;
  const across = still.w / level.width;
  const down = still.h / level.height;
  const index = (at: number, step: number) => Math.floor(at / (TILE_SIDE * step));
  const left = Math.max(0, index(seen.x - still.x, across));
  const top = Math.max(0, index(seen.y - still.y, down));
  const right = Math.min(level.columns - 1, index(seen.x + seen.w - still.x, across));
  const bottom = Math.min(level.rows - 1, index(seen.y + seen.h - still.y, down));
  return left > right || top > bottom ? null : { left, right, top, bottom };
}

/** The box that holds another once turned by so many degrees about the middle of `about`. */
export function boxOf({ x, y, w, h }: Bounds, degrees: number, about: Bounds): Bounds {
  const corners = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  const points = turned(corners, (degrees * Math.PI) / 180, middleOf(about));
  return enclosing(points.map((point) => ({ ...point, w: 0, h: 0 }))) ?? about;
}
