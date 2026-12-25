import { SCREEN_LIMITS } from "./limits";

/**
 * A page's far view past its one picture (`SCREEN_LIMITS.sheetSide`): levels of tiles, each level
 * half the scale of the one above, on a grid of the page's own units, so a screen that moves
 * changes the tiles it leaves and the ones it reaches and no other. A board seen closer than its
 * one picture shows sharp reads the few tiles in sight, where it read a thumbnail or an image a
 * screen: a view of a hundred screens is six tiles and a twentieth of the weight.
 *
 * The worker that draws the tiles and the board that cuts them read every place from here, so
 * a screen is cut where it was drawn, to the pixel.
 */
export const FAR = {
  /** A tile's side, in pixels. */
  tile: 1024,
  /**
   * The finest level's scale, in pixels a unit of the page: a screen 1440 wide is 432 there, as
   * wide as it takes on a Retina display at 15 %, so a first visit from afar is sharp from a few
   * tiles, not from an image a screen (11/12/2026). Past it, a screen is read from its own images.
   */
  top: 0.3,
  /** The levels at most, the finest first: 0.3, 0.15, 0.075, 0.0375, 0.01875. */
  levels: 5,
  /**
   * The finest level a screen's small copy is cut from, 0.15: every screen of an open page holds
   * one. A cut from a finer level is a sharp copy, held within the bound of the sharp copies and
   * given back with them: the small copies of a page of a thousand screens seen at 9 % would hold
   * 576 MB at the finest level.
   */
  copies: 1,
  /** A level is drawn only this much finer than the page's one picture, which serves under it. */
  finer: 1.5,
} as const;

export interface FarBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A level's scale, in pixels a unit of the page: level 0 the finest. */
export function farScale(level: number): number {
  return FAR.top / 2 ** level;
}

/**
 * The scale of a page's one picture: its screens within `sheetSide` on the longest side, and no
 * screen wider than its thumbnail, which holds no more detail.
 */
export function sheetScale(boxes: readonly FarBox[]): number {
  if (boxes.length === 0) return 1;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const longest = Math.max(
    1,
    ...boxes.map((box) => box.x + box.w - left),
    ...boxes.map((box) => box.y + box.h - top),
  );
  const widest = Math.max(...boxes.map((box) => box.w));
  return Math.min(SCREEN_LIMITS.sheetSide / longest, SCREEN_LIMITS.thumbWidth / widest, 1);
}

/** The levels a page of these screens has, the finest first: none where its one picture is as fine. */
export function farLevels(boxes: readonly FarBox[]): number[] {
  const under = sheetScale(boxes) * FAR.finer;
  const levels: number[] = [];
  for (let level = 0; level < FAR.levels; level++) if (farScale(level) > under) levels.push(level);
  return levels;
}

/**
 * What a screen is drawn from at a level: its thumbnail while that holds the detail, its image from
 * afar past it, and nothing where even that would be stretched: it is then left out of the level.
 */
export function farSource(box: FarBox, level: number): "thumb" | "small" | null {
  const wide = box.w * farScale(level);
  // Never stretched: a tile holds as many pixels of a screen as it shows (11/12/2026).
  if (wide <= Math.min(SCREEN_LIMITS.thumbWidth, box.w)) return "thumb";
  const small = Math.min(
    SCREEN_LIMITS.smallWidth,
    Math.sqrt((SCREEN_LIMITS.smallPixels * box.w) / Math.max(1, box.h)),
  );
  return wide <= small ? "small" : null;
}

/** A screen's place at a level, in the level's own pixels, whole ones so two neighbours share none. */
export function farPlace(box: FarBox, level: number): FarBox {
  const scale = farScale(level);
  return {
    x: Math.round(box.x * scale),
    y: Math.round(box.y * scale),
    w: Math.max(1, Math.round(box.w * scale)),
    h: Math.max(1, Math.round(box.h * scale)),
  };
}

/** The tiles a place lies on, each with the part of the place it holds, in the tile's own pixels. */
export function farTiles(
  place: FarBox,
): { col: number; row: number; x: number; y: number; w: number; h: number }[] {
  const tiles: { col: number; row: number; x: number; y: number; w: number; h: number }[] = [];
  const last = { col: Math.floor((place.x + place.w - 1) / FAR.tile), row: 0 };
  last.row = Math.floor((place.y + place.h - 1) / FAR.tile);
  for (let row = Math.floor(place.y / FAR.tile); row <= last.row; row++)
    for (let col = Math.floor(place.x / FAR.tile); col <= last.col; col++) {
      const x0 = Math.max(place.x, col * FAR.tile);
      const y0 = Math.max(place.y, row * FAR.tile);
      const x1 = Math.min(place.x + place.w, (col + 1) * FAR.tile);
      const y1 = Math.min(place.y + place.h, (row + 1) * FAR.tile);
      tiles.push({
        col,
        row,
        x: x0 - col * FAR.tile,
        y: y0 - row * FAR.tile,
        w: x1 - x0,
        h: y1 - y0,
      });
    }
  return tiles;
}

/** A tile's name in a page's far view: its level, its column and its row. */
export const farTileName = (level: number, col: number, row: number) => `${level}/${col}_${row}`;
