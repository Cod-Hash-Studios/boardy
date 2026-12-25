import type { Picture } from "@app/canvas/render/tiles";
import {
  FAR,
  type FarBox,
  farPlace,
  farSource,
  farTileName,
  farTiles,
} from "@app/types/modules/screens/far";
import type { PageSnapshot, ScreenPlace } from "../engine/page-store";

/** A part of one of the far view's pictures, `x`, `y`, `w` and `h` in it, and where the screen has it. */
export interface FarPiece extends FarBox {
  readonly url: string;
  readonly left: number;
  readonly top: number;
}

/** A screen as its page's far view shows it: cut out of pictures that hold many. */
export interface FarCut extends Picture {
  readonly height: number;
  readonly pieces: readonly FarPiece[];
}

/**
 * A screen's lightest cut at least `width` wide, or null: seen for the first time from afar, a page
 * is read from a few pictures and not from one a screen.
 */
export function farCutOf(
  view: PageSnapshot["far"],
  { id, far }: Pick<ScreenPlace, "id" | "far">,
  width: number,
): FarCut | null {
  if (!far) return null;
  const { url, box, x, y, w, h } = far;
  // The one picture is drawn again with any of its screens: its address names what every cut shows.
  if (w >= width)
    return {
      url: `${url}#${id}`,
      width: w,
      height: h,
      pieces: [{ url, x, y, w, h, left: 0, top: 0 }],
    };
  if (!view) return null;
  for (let level = FAR.levels - 1; level >= 0; level--) {
    const place = farPlace(box, level);
    if (place.w < width || !farSource(box, level)) continue;
    const tiles = farTiles(place);
    // One not drawn yet leaves the screen to a finer level, whose own may all be there.
    if (tiles.some(({ col, row }) => !(farTileName(level, col, row) in view.drawn))) continue;
    const pieces = tiles.map(({ col, row, ...part }) => {
      const name = farTileName(level, col, row);
      return {
        url: `${view.tiles}/${name}.webp?v=${view.drawn[name]}`,
        ...part,
        left: col * FAR.tile + part.x - place.x,
        top: row * FAR.tile + part.y - place.y,
      };
    });
    return { url: `${url}#${level}/${id}`, width: place.w, height: place.h, pieces };
  }
  return null;
}
