import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { pictureFor } from "../../src/render/picture-source";
import {
  deepestLevel,
  levelOf,
  placeOf,
  requestOf,
  rootLevel,
  type Still,
  TILE_SIDE,
  tilesIn,
  wantedLevel,
} from "../../src/render/tiles";

const still: fc.Arbitrary<Still> = fc.record({
  id: fc.constant("s"),
  version: fc.constant("1"),
  x: fc.integer({ min: -1e5, max: 1e5 }),
  y: fc.integer({ min: -1e5, max: 1e5 }),
  w: fc.integer({ min: 200, max: 3000 }),
  h: fc.integer({ min: 200, max: 12_000 }),
  pictures: fc.constant([
    { url: "/thumb", width: 192 },
    { url: "/image", width: 640 },
    { url: "/large", width: 1280 },
  ]),
});
const density = fc.double({ min: 0.01, max: 8, noNaN: true });

describe("a screen's levels", () => {
  test("the one wanted is as dense as the view, twice at most, unless the images hold no more", () => {
    fc.assert(
      fc.property(still, density, (one, seen) => {
        const wanted = wantedLevel(one, seen);
        if (wanted > rootLevel(one)) expect(2 ** wanted).toBeLessThanOrEqual(2 * seen * 1.001);
        if (wanted < deepestLevel(one)) expect(2 ** wanted).toBeGreaterThanOrEqual(seen * 0.999);
      }),
    );
  });

  test("the deepest is the widest image itself, texel for texel", () => {
    fc.assert(
      fc.property(still, (one) => {
        const { width } = levelOf(one, deepestLevel(one));
        expect(width).toBeLessThanOrEqual(1280);
        expect(width).toBeGreaterThanOrEqual(Math.min(1280, Math.floor(one.w / 8)));
      }),
    );
  });

  test("its tiles cover the screen to its edges, each over the last, and never past them", () => {
    fc.assert(
      fc.property(still, density, (one, seen) => {
        const level = levelOf(one, wantedLevel(one, seen));
        const texel = one.w / level.width;
        let right = one.x;
        for (let column = 0; column < level.columns; column++) {
          const { on, drawn } = placeOf(one, level, column, 0);
          expect(on.x).toBeCloseTo(column === 0 ? one.x : right - texel, 5);
          expect(on.w).toBeCloseTo(drawn.w * texel, 5);
          // Nearer its edge than half a texel, the GPU mixes in the next tile of the sheet.
          const { width } = requestOf(one, level, column, 0);
          expect(drawn.x).toBeGreaterThanOrEqual(0.5);
          expect(drawn.x + drawn.w).toBeLessThanOrEqual(width - 0.5);
          right = on.x + on.w;
        }
        expect(right).toBeCloseTo(one.x + one.w, 5);
        const { on } = placeOf(one, level, 0, level.rows - 1);
        expect(on.y + on.h).toBeCloseTo(one.y + one.h, 5);
      }),
    );
  });

  test("the tiles a box meets hold every point of the screen in the box", () => {
    fc.assert(
      fc.property(
        still,
        density,
        fc.double({ min: 0, max: 0.999, noNaN: true }),
        fc.double({ min: 0, max: 0.999, noNaN: true }),
        (one, seen, across, down) => {
          const level = levelOf(one, wantedLevel(one, seen));
          const at = { x: one.x + across * one.w, y: one.y + down * one.h, w: 1, h: 1 };
          const range = tilesIn(one, level, at);
          expect(range).not.toBeNull();
          if (!range) return;
          const column = Math.floor((across * level.width) / TILE_SIDE);
          const row = Math.floor((down * level.height) / TILE_SIDE);
          expect(range.left).toBeLessThanOrEqual(column);
          expect(range.right).toBeGreaterThanOrEqual(column);
          expect(range.top).toBeLessThanOrEqual(row);
          expect(range.bottom).toBeGreaterThanOrEqual(row);
        },
      ),
    );
  });
});

test("an image is read from the lightest picture that holds it, else the widest", () => {
  const pictures = [
    { url: "/large", width: 1280 },
    { url: "/thumb", width: 192 },
    { url: "/image", width: 640 },
  ];
  expect(pictureFor(pictures, 100)?.url).toBe("/thumb");
  expect(pictureFor(pictures, 220)?.url).toBe("/image");
  // An eighth short at most: a screen of 1440 at half its sharp size is not worth 2880 pixels.
  const wide = [...pictures, { url: "/sharp", width: 2880 }];
  expect(pictureFor(wide, 1440)?.url).toBe("/large");
  expect(pictureFor(wide, 1500)?.url).toBe("/sharp");
  expect(pictureFor(pictures, 4000)?.url).toBe("/large");
  expect(pictureFor([], 100)).toBeNull();
});

test("the tiles a turned image needs are those the view falls on once turned back", () => {
  const still = {
    id: "a",
    version: "1",
    x: 0,
    y: 0,
    w: 4080,
    h: 510,
    pictures: [{ url: "/a", width: 4080 }],
  };
  const level = levelOf(still, 0);
  const seen = { x: 1900, y: 1900, w: 200, h: 200 };
  expect(tilesIn(still, level, seen)).toBeNull();
  // Upright, its right end is where its foot was looked for.
  expect(tilesIn({ ...still, angle: 90 }, level, seen)?.right).toBe(7);
});
