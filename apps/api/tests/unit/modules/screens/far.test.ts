import { describe, expect, it } from "bun:test";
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
import { overlapping, type SheetScreen, tilePlans } from "../../../../src/modules/screens/sheet";

/**
 * A page's far view, level by level: the worker draws a screen on the tiles it lies on and the
 * board cuts it out of them, both from these places, so they must cover it whole and once.
 */
const shown = (id: string, x: number, y: number, w: number, h: number): SheetScreen => ({
  id,
  x,
  y,
  w,
  h,
  at: 1,
  px: 0,
  py: 0,
  pw: 1,
  ph: 1,
});

describe("a far view's tiles", () => {
  it("hold a place whole and once, whatever tiles it lies across, each part inside its tile", () => {
    for (const box of [
      { x: 0, y: 0, w: 390, h: 844 },
      { x: 6_700, y: -13_000, w: 1440, h: 12_000 },
      { x: -20_480, y: 6_826, w: 3466, h: 2000 },
    ]) {
      const place = farPlace(box, 0);
      const parts = farTiles(place);
      expect(parts.reduce((sum, part) => sum + part.w * part.h, 0)).toBe(place.w * place.h);
      for (const part of parts) {
        expect(part.x).toBeGreaterThanOrEqual(0);
        expect(part.y).toBeGreaterThanOrEqual(0);
        expect(part.x + part.w).toBeLessThanOrEqual(FAR.tile);
        expect(part.y + part.h).toBeLessThanOrEqual(FAR.tile);
      }
      expect(new Set(parts.map((part) => farTileName(0, part.col, part.row))).size).toBe(
        parts.length,
      );
    }
  });

  it("are drawn for a wide page alone, and leave out a screen no image of it shows that large", () => {
    const near = [shown("a", 0, 0, 390, 844), shown("b", 500, 0, 390, 844)];
    // Two phones side by side: the page's one picture is as fine as their thumbnails.
    expect(sheetScale(near)).toBeCloseTo(192 / 390, 5);
    expect(farLevels(near)).toEqual([]);
    expect(tilePlans(near).size).toBe(0);
    const wide = [shown("a", 0, 0, 390, 844), shown("b", 150_000, 0, 6000, 4000)];
    expect(farLevels(wide)).toEqual([0, 1, 2]);
    // The phone is drawn from its thumbnail at the finest level; a screen 6000 wide would be 1800
    // pixels there and 900 at the next, past what its image from afar holds: left to its own images.
    expect(farSource(wide[0] as SheetScreen, 0)).toBe("thumb");
    // A screen 200 pixels wide at 0.15 is a little wider than its thumbnail: never stretched from
    // it, a fifth soft on the display (11/12/2026), but drawn from its image from afar.
    expect(farSource(shown("c", 0, 0, 1334, 844) as SheetScreen, 1)).toBe("small");
    expect(farSource(wide[1] as SheetScreen, 0)).toBeNull();
    expect(farSource(wide[1] as SheetScreen, 1)).toBeNull();
    expect(farSource(wide[1] as SheetScreen, 2)).toBe("small");
    const plans = tilePlans(wide);
    expect(
      [...plans.values()]
        .flatMap((plan) => plan.screens.map((screen) => `${plan.level}${screen.id}`))
        .sort(),
      // The wide one lies across two tiles of its level: it is drawn on both.
    ).toEqual(["0a", "1a", "2a", "2b", "2b"]);
  });

  it("are cut for no screen that lies on another, whose pixels it could show", () => {
    const page = [
      shown("a", 0, 0, 390, 844),
      shown("beside", 390, 0, 390, 844),
      shown("under", 1000, 0, 390, 844),
      shown("over", 1200, 800, 390, 844),
      shown("below", 1000, 1700, 390, 844),
    ];
    expect([...overlapping(page)].sort()).toEqual(["over", "under"]);
  });

  it("change their digest with what they show, and with nothing else", () => {
    const page = [shown("a", 0, 0, 390, 844), shown("b", 150_000, 0, 1440, 900)];
    const before = tilePlans(page);
    const moved = tilePlans([page[0] as SheetScreen, { ...(page[1] as SheetScreen), y: 40 }]);
    const name = farTileName(0, 0, 0);
    expect(moved.get(name)?.digest).toBe(before.get(name)?.digest as string);
    const other = farTileName(0, Math.floor((150_000 * farScale(0)) / FAR.tile), 0);
    expect(moved.get(other)?.digest).not.toBe(before.get(other)?.digest as string);
  });

  it("change their digest with their level's scale: a tile named alike at another is drawn again", () => {
    // The phone alone on the first tile of every level, drawn from its thumbnail at each: what the
    // tile shows is the same list, at two scales. Renumbered levels (0.15 became level 1 on
    // 11/12/2026) would otherwise have kept a tile drawn at the old scale under the new name.
    const plans = tilePlans([shown("a", 0, 0, 390, 844), shown("b", 150_000, 0, 6000, 4000)]);
    const one = plans.get(farTileName(1, 0, 0));
    const two = plans.get(farTileName(2, 0, 0));
    expect(one?.screens.map((screen) => screen.id)).toEqual(["a"]);
    expect(two?.screens.map((screen) => screen.id)).toEqual(["a"]);
    expect(one?.digest).not.toBe(two?.digest as string);
  });
});
