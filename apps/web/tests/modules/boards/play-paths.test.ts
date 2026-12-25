import { describe, expect, it } from "bun:test";
import { pathsOf } from "@/modules/boards/components/play-paths";

const screens = ["home", "cart", "pay", "help", "about"].map((id) => ({
  id,
  w: 390,
  h: 844,
  frameH: 844,
}));
const link = (pair: string) => {
  const [from = "", to = ""] = pair.split(" > ");
  return { from, to };
};
/** The screens of each step, from left to right, with the line they stand on. */
const steps = (map: ReturnType<typeof pathsOf<(typeof screens)[number]>>) =>
  Object.entries(Object.groupBy(map.cards, ({ x }) => x)).map(([, cards]) =>
    (cards ?? []).map(({ screen }) => screen.id),
  );

describe("the map of a page's links (PRO-11)", () => {
  it("goes from the start, a step to the right of the first screen that opens each", () => {
    const links = ["cart > pay", "cart > home", "home > pay", "pay > cart"].map(link);
    const map = pathsOf(screens, { startId: "cart", links });
    expect(steps(map)).toEqual([["cart"], ["pay", "home"]]);
    expect(map.alone.map(({ id }) => id)).toEqual(["help", "about"]);
    // Each the other: one line, two heads.
    expect(map.arrows.map(({ from, to, both }) => [from, to, both])).toEqual([
      ["cart", "pay", true],
      ["cart", "home", false],
      ["home", "pay", false],
    ]);
    // Of one step, they stand clear of each other.
    const [, pay, home] = map.cards;
    expect(home?.y).toBeGreaterThan((pay?.y ?? 0) + 240);
  });

  it("begins another journey, below, for what the start does not reach, a ring of links included", () => {
    const links = ["home > cart", "help > about", "about > help"].map(link);
    const map = pathsOf(screens, { startId: null, links });
    expect(steps(map)).toEqual([
      ["home", "help"],
      ["cart", "about"],
    ]);
    const at = new Map(map.cards.map(({ screen, y }) => [screen.id, y]));
    expect(at.get("help")).toBeGreaterThan(at.get("home") as number);
    expect(map.alone.map(({ id }) => id)).toEqual(["pay"]);
  });

  it("draws no card with no link at all, and nothing for a link to a screen taken off the page", () => {
    expect(pathsOf(screens, { startId: "pay", links: [] })).toMatchObject({
      cards: [],
      arrows: [],
    });
    const gone = pathsOf(screens, { startId: null, links: [link("home > gone")] });
    expect(gone.arrows).toEqual([]);
    expect(pathsOf([], { startId: null, links: [] })).toMatchObject({ cards: [], w: 0, h: 0 });
  });
});
