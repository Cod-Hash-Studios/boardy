import { describe, expect, it } from "bun:test";
import { flowsOf } from "../../../../src/modules/boards/flows";

const container = (id: string, parentId: string | null, x: number, y: number) => ({
  id,
  parentId,
  name: id.toUpperCase(),
  x,
  y,
});
const screen = (id: string, parentId: string | null) => ({ id, parentId });

describe("PRO-22: the paths of a page", () => {
  // Handed out of order: `shop` lies over `help`, `cart` left of `pay` at one height.
  const containers = [
    container("help", null, 0, 900),
    container("pay", "shop", 600, 100),
    container("cart", "shop", 0, 100),
    container("shop", null, 0, 0),
    container("empty", null, 900, 0),
  ];
  const screens = [
    screen("s1", "cart"),
    screen("s2", "pay"),
    screen("s3", "cart"),
    screen("s4", null),
    screen("s5", "help"),
  ];

  it("reads the page's own screens first, then its sections from the top, then from the left", () => {
    expect(flowsOf(containers, screens)).toEqual([
      { id: null, name: "", within: null, screens: ["s4"] },
      { id: "cart", name: "CART", within: "SHOP", screens: ["s1", "s3"] },
      { id: "pay", name: "PAY", within: "SHOP", screens: ["s2"] },
      { id: "help", name: "HELP", within: null, screens: ["s5"] },
    ]);
  });

  it("puts what a section holds itself before the sections in it", () => {
    expect(flowsOf(containers, [screen("s1", "cart"), screen("s2", "shop")])).toEqual([
      { id: "shop", name: "SHOP", within: null, screens: ["s2"] },
      { id: "cart", name: "CART", within: "SHOP", screens: ["s1"] },
    ]);
  });

  it("says one section and what it holds alone, never what holds it", () => {
    expect(flowsOf(containers, screens, "shop").map(({ id }) => id)).toEqual(["cart", "pay"]);
    expect(flowsOf(containers, screens, "cart")).toEqual([
      { id: "cart", name: "CART", within: null, screens: ["s1", "s3"] },
    ]);
  });

  it("has none on a page with no screen", () => {
    expect(flowsOf(containers, [])).toEqual([]);
  });
});
