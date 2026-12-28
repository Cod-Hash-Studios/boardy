import { describe, expect, it } from "bun:test";
import { aReference } from "@app/types/modules/library/testing";
import { vividOf } from "@/lib/vivid";
import { framed } from "@/modules/library/lib/framed";
import { laidIn, WALLS, wallOf } from "@/modules/library/lib/laid";
import { near } from "@/modules/library/lib/near";

const page = (id: string) => aReference(id);
const phone = (id: string) => aReference(id, { device: "phone", width: 600, height: 1300 });

describe("the wall", () => {
  it("LIB-21: puts each picture under the shortest column, in the answer's order", () => {
    const tall = aReference("tall", { height: 2400 });
    const { places, tallest } = laidIn([tall, page("a"), page("b"), page("c")], 2);
    expect(places.map(({ column }) => column)).toEqual([0, 1, 1, 1]);
    expect(places.map(({ above }) => above)).toEqual([0, 0, 0.625, 1.25]);
    expect(tallest).toEqual({ above: 2, gaps: 1 });
  });

  it("fills a phone's column among pages, and takes more columns for phones alone", () => {
    const mixed = laidIn([page("a"), phone("b"), page("c")], 2);
    expect(mixed.places.map(({ column }) => column)).toEqual([0, 1, 0]);
    expect(mixed.tallest.above).toBeCloseTo(1300 / 600);
    const columns = WALLS.map(({ name }) =>
      Reflect.get(wallOf([phone("a"), phone("b")]).wall, `--${name}n`),
    );
    expect(columns).toEqual([2, 5, 6, 8]);
  });

  it("has a place for nothing at all", () => {
    expect(wallOf([])).toMatchObject({ wall: { "--sr": 0, "--sk": 0 }, places: [] });
  });
});

describe("a part framed", () => {
  it("LIB-23: stays inside the picture, however near its edge the part is", () => {
    for (const area of [
      { x: 0, y: 0, w: 30, h: 20 },
      { x: 80, y: 90, w: 20, h: 10 },
      { x: 5, y: 40, w: 90, h: 10 },
      { x: 0, y: 0, w: 100, h: 100 },
    ]) {
      const [x = 1, y = 1, scale = 0] = (framed(area).match(/-?[\d.]+/g) ?? []).map(Number);
      expect(scale).toBeGreaterThanOrEqual(1);
      for (const shift of [x, y]) {
        expect(shift).toBeLessThanOrEqual(0);
        expect(shift).toBeGreaterThanOrEqual(99.9 - 100 * scale);
      }
    }
    expect(framed(null)).toBe("none");
  });
});

it("LIB-24: the most like it come first, never another page of its own site", () => {
  const shop = aReference("shop", { types: ["checkout"], style: ["warm", "serif"] });
  const alike = near(
    shop,
    [
      shop,
      aReference("dark", { style: ["dark"] }),
      aReference("twin", { types: ["checkout"], style: ["warm"] }),
      aReference("same", { types: ["checkout"], style: ["warm", "serif"], site: shop.site }),
    ],
    2,
  );
  expect(alike.map(({ id }) => id)).toEqual(["twin", "dark"]);
});

it("LIB-20: a page is lit by what is vivid of its pictures, never a grey, a black or a brown", () => {
  expect(vividOf(["#14151b", "#f1f1fa", "#6a6a6c", "#8a5a3c", "#836f54"], 3)).toEqual([]);
  expect(vividOf(["#a0ef80", "#9be87c", "#2f6df0", "#f27bb5", "#e0342b"], 3)).toEqual([
    "#a0ef80",
    "#2f6df0",
    "#f27bb5",
  ]);
});
