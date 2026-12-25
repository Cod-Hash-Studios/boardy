import {
  FAR,
  farLevels,
  farPlace,
  farScale,
  farSource,
  farTileName,
  farTiles,
  sheetScale,
} from "@app/types/modules/screens/far";

/**
 * A page's far view: every screen's thumbnail laid out as on the page, in one picture
 * (`drawPageSheets`). A board of a thousand screens read a thousand thumbnails as it opened, each a
 * round trip to its server and megabytes in all; it reads this picture instead, a hundredth of
 * their weight, and each screen's place in it from the page's own answer.
 */

/** A screen as a far view shows it: where it stood, how large, which drawing, and its place in the picture. */
export interface SheetScreen {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** When the thumbnail laid in was drawn, in milliseconds. */
  at: number;
  /** Its place in the picture, in pixels. */
  px: number;
  py: number;
  pw: number;
  ph: number;
}

/** What a far view reads of a screen. */
interface Placed {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  imageThumbKey: string | null;
  imageDrawnAt: Date | null;
}

/**
 * The far view of a page's screens: the picture's size and each screen's place in it, whole pixels
 * so two neighbours never share one. `SCREEN_LIMITS.sheetSide` on its longest side at most, and no
 * screen wider than its thumbnail, which holds no more detail. Null with no screen drawn.
 */
export function sheetLayout(
  rows: readonly Placed[],
): { width: number; height: number; screens: SheetScreen[] } | null {
  const drawn = rows.filter(
    (row) => row.imageThumbKey !== null && row.imageDrawnAt !== null && row.w > 0 && row.h > 0,
  );
  if (drawn.length === 0) return null;
  const left = Math.min(...drawn.map((row) => row.x));
  const top = Math.min(...drawn.map((row) => row.y));
  const scale = sheetScale(drawn);
  const screens = drawn
    .map((row) => ({
      id: row.id,
      x: row.x,
      y: row.y,
      w: row.w,
      h: row.h,
      at: (row.imageDrawnAt as Date).getTime(),
      px: Math.round((row.x - left) * scale),
      py: Math.round((row.y - top) * scale),
      pw: Math.max(1, Math.round(row.w * scale)),
      ph: Math.max(1, Math.round(row.h * scale)),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    width: Math.max(...screens.map((screen) => screen.px + screen.pw)),
    height: Math.max(...screens.map((screen) => screen.py + screen.ph)),
    screens,
  };
}

/** Whether a far view still shows a screen as it stands: where it was, as large, the same drawing. */
export function shownAsItStands(kept: SheetScreen, row: Placed): boolean {
  return (
    row.imageThumbKey !== null &&
    kept.at === row.imageDrawnAt?.getTime() &&
    Math.abs(kept.x - row.x) < 0.5 &&
    Math.abs(kept.y - row.y) < 0.5 &&
    Math.abs(kept.w - row.w) < 0.5 &&
    Math.abs(kept.h - row.h) < 0.5
  );
}

/** The screens that lie on one another: cut out of the one picture, each could show the other's pixels. */
export function overlapping(screens: readonly SheetScreen[]): ReadonlySet<string> {
  const rising = [...screens].sort((a, b) => a.x - b.x);
  const found = new Set<string>();
  for (const [at, one] of rising.entries())
    for (const other of rising.slice(at + 1)) {
      if (other.x >= one.x + one.w) break;
      if (other.y >= one.y + one.h || one.y >= other.y + other.h) continue;
      found.add(one.id).add(other.id);
    }
  return found;
}

/**
 * Whether a far view drawn shows what a layout would: nothing to draw again. Each screen is read
 * field by field, never as text: the list kept comes back from the database with its keys in the
 * database's order, and two texts of the same screens then differ, which drew a page's picture
 * again at every run.
 */
export function sameSheet(kept: readonly SheetScreen[] | undefined, now: readonly SheetScreen[]) {
  const said = (screen: SheetScreen) =>
    [
      screen.id,
      screen.x,
      screen.y,
      screen.w,
      screen.h,
      screen.at,
      screen.px,
      screen.py,
      screen.pw,
      screen.ph,
    ].join(" ");
  return (
    kept !== undefined &&
    kept.length === now.length &&
    kept.every((screen, at) => said(screen) === said(now[at] as SheetScreen))
  );
}

/** A tile of a page's far view as it is to be drawn: the screens it shows, each where and from what. */
export interface TilePlan {
  level: number;
  col: number;
  row: number;
  /** What it shows, in a word: a tile drawn from the same is not drawn again. */
  digest: string;
  screens: {
    id: string;
    source: "thumb" | "small";
    /** Its whole place, from the tile's corner: the tile shows the part that lies on it. */
    left: number;
    top: number;
    width: number;
    height: number;
  }[];
}

/**
 * The tiles of a far view's levels (`@app/types`' `far.ts`), from the screens its one picture
 * shows: each tile a screen lies on at each level it is drawn at. Read from the far view as drawn,
 * the same list says which tiles still show the page as it stood then.
 */
export function tilePlans(shown: readonly SheetScreen[]): Map<string, TilePlan> {
  const plans = new Map<string, TilePlan & { parts: string[] }>();
  for (const level of farLevels(shown))
    for (const screen of shown) {
      const source = farSource(screen, level);
      if (!source) continue;
      const place = farPlace(screen, level);
      for (const tile of farTiles(place)) {
        const name = farTileName(level, tile.col, tile.row);
        let plan = plans.get(name);
        if (!plan) {
          plan = { level, col: tile.col, row: tile.row, digest: "", screens: [], parts: [] };
          plans.set(name, plan);
        }
        plan.screens.push({
          id: screen.id,
          source,
          left: place.x - tile.col * FAR.tile,
          top: place.y - tile.row * FAR.tile,
          width: place.w,
          height: place.h,
        });
        // What it is drawn from too: a tile drawn from another picture of a screen is drawn again.
        plan.parts.push(
          `${screen.id}:${screen.x}:${screen.y}:${screen.w}:${screen.h}:${screen.at}:${source}`,
        );
      }
    }
  // Its level's scale too: a tile named alike at another scale (the levels renumbered) is drawn again.
  for (const plan of plans.values())
    plan.digest = new Bun.CryptoHasher("sha256")
      .update(`${farScale(plan.level)}|${plan.parts.sort().join("|")}`)
      .digest("hex");
  return plans;
}
