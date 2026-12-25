import { expect, test } from "bun:test";
import { farCutOf } from "../../../../src/modules/boards/canvas/far-pictures";

const box = { x: 0, y: 0, w: 1440, h: 900 };
/** A screen drawn 96 wide in the page's one picture, and standing at `at` on the page. */
const screen = (at = box) => ({
  id: "home",
  far: { url: "sheet?v=7", x: 10, y: 20, w: 96, h: 60, box: at },
});
const view = (...names: string[]) => ({
  tiles: "tiles",
  drawn: Object.fromEntries(names.map((name) => [name, 5])),
});

test("a screen is cut from the lightest picture as wide as it is seen, and from none past them all", () => {
  const all = view("0/0_0", "1/0_0");
  const cut = (width: number) => farCutOf(all, screen(), width);
  expect(cut(90)).toEqual({
    url: "sheet?v=7#home",
    width: 96,
    height: 60,
    pieces: [{ url: "sheet?v=7", x: 10, y: 20, w: 96, h: 60, left: 0, top: 0 }],
  });
  expect(cut(180)).toMatchObject({
    width: 216,
    height: 135,
    pieces: [{ url: "tiles/1/0_0.webp?v=5", x: 0, y: 0, w: 216, h: 135 }],
  });
  expect(cut(360)).toMatchObject({ width: 432, pieces: [{ url: "tiles/0/0_0.webp?v=5" }] });
  expect(cut(720)).toBeNull();
});

test("a screen across two tiles is put together from both", () => {
  // 1000 pixels from the left at 0.15 a unit: 24 of its 216 on the first tile.
  const cut = farCutOf(view("1/0_0", "1/1_0"), screen({ ...box, x: 6667 }), 180);
  expect(cut?.pieces).toEqual([
    { url: "tiles/1/0_0.webp?v=5", x: 1000, y: 0, w: 24, h: 135, left: 0, top: 0 },
    { url: "tiles/1/1_0.webp?v=5", x: 0, y: 0, w: 192, h: 135, left: 24, top: 0 },
  ]);
});

test("a level with a tile not drawn yet leaves it to a finer one, else to the screen's own image", () => {
  expect(farCutOf(view("0/0_0"), screen(), 180)?.width).toBe(432);
  expect(farCutOf(view("1/0_0"), screen({ ...box, x: 6667 }), 180)).toBeNull();
  expect(farCutOf(null, screen(), 180)).toBeNull();
  expect(farCutOf(view("1/0_0"), { id: "home", far: null }, 40)).toBeNull();
});
