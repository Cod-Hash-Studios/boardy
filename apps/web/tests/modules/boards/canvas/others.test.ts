import { afterEach, describe, expect, test } from "bun:test";
import { Arrivals, Others } from "../../../../src/modules/boards/canvas/others";
import type { PageSnapshot } from "../../../../src/modules/boards/engine/page-store";
import type { LiveDrag, LivePeerView } from "../../../../src/modules/boards/engine/presence";

const zone = { kind: "zone", parentId: null, depth: 0, name: "", object: null } as const;
const box = { x: 100, y: 100, w: 100, h: 100 };
const pageOf = (x = 100): PageSnapshot => ({
  pageId: "page",
  revision: 1,
  nodes: new Map(["zone", "held", "other"].map((id) => [id, { ...zone, ...box, id, x }])),
  screens: new Map(),
});
const drags = (drag: LiveDrag | null, pageId = "page"): Map<string, LivePeerView> =>
  new Map([
    [
      "tab",
      {
        connection: "tab",
        userId: "u",
        name: "Ana",
        pageId,
        cursor: null,
        drag,
        view: null,
        selection: [],
        plays: null,
      },
    ],
  ]);
const closing: Others[] = [];
afterEach(() => {
  for (const others of closing.splice(0)) others.close();
});
/** The others over a board whose zone holds one thing. */
function setUp() {
  const mine = new Set<string>();
  const others = new Others({
    withHeld: (ids) => ids.flatMap((id) => (id === "zone" ? ["zone", "held"] : [id])),
    isMine: (id) => mine.has(id),
    wake: () => {},
  });
  closing.push(others);
  const xs = (page: PageSnapshot) => [...page.nodes.values()].map(({ x }) => x);
  return { others, mine, xs };
}
const drag = { ids: ["zone"], dx: 50, dy: 0 };

describe("what the others drag", () => {
  test("is drawn where they have it, with all it holds, and costs nothing while they drag nothing", () => {
    const { others, xs } = setUp();
    const page = pageOf();
    others.hear(drags(null));
    expect(others.over(page, 0) === page).toBe(true);
    others.hear(drags(drag, "elsewhere"));
    expect(others.over(page, 0) === page).toBe(true);
    others.hear(drags(drag));
    const shown = others.over(page, 0);
    expect(xs(shown)).toEqual([150, 150, 100]);
    expect([...others.held]).toEqual(["zone", "held"]);
    // A cursor that moves draws the page no more than it was.
    others.hear(drags(drag));
    expect(others.over(page, 16) === shown).toBe(true);
  });

  test("stays where this hand has it", () => {
    const { others, mine, xs } = setUp();
    mine.add("held");
    others.hear(drags(drag));
    expect(xs(others.over(pageOf(), 0))).toEqual([150, 100, 100]);
  });

  test("let go, waits where it is for the page, never drawn back meanwhile nor moved twice", () => {
    const { others, xs } = setUp();
    const page = pageOf();
    others.hear(drags(drag));
    others.over(page, 0);
    others.hear(drags(null));
    expect(xs(others.over(page, 100))).toEqual([150, 150, 100]);
    const after = pageOf(150);
    expect(others.over(after, 900) === after).toBe(true);
    expect(others.held.size).toBe(0);
  });

  test("let go further than it was last told, is where the page has it as soon as the page knows", () => {
    const { others } = setUp();
    others.hear(drags(drag));
    others.over(pageOf(), 0);
    others.hear(drags(null));
    others.over(pageOf(), 100);
    // The room carries a drag's last steps to nobody: 150 was told, 160 written.
    const written = pageOf(160);
    expect(others.over(written, 200) === written).toBe(true);
    // Heard with the page itself, too.
    others.hear(drags(drag));
    others.over(written, 300);
    others.hear(drags(null));
    const again = pageOf(230);
    expect(others.over(again, 400) === again).toBe(true);
  });

  test("let go and never written, goes back after a while", () => {
    const { others } = setUp();
    const page = pageOf();
    others.hear(drags(drag));
    others.over(page, 0);
    others.hear(drags(null));
    others.over(page, 100);
    others.hear(drags(null));
    expect(others.over(page, 4100) === page).toBe(true);
  });
});

describe("screens that arrive (BRD-36)", () => {
  function arrivals() {
    const places = new Map([["old", { ...box }]]);
    const told: (string | null)[] = [];
    let view = { x: 0, y: 0, w: 1000, h: 1000 };
    const one = new Arrivals(["old"], {
      placeOf: (id) => places.get(id),
      view: () => view,
      tell: (ids) => told.push(ids && [...ids].join()),
    });
    const look = (x: number) => {
      view = { ...view, x };
      one.look();
    };
    return { one, places, told, look };
  }

  test("are said while none is in view, until one is", () => {
    const { one, places, told, look } = arrivals();
    places
      .set("near", { ...box })
      .set("far", { ...box, x: 5000 })
      .set("farther", { ...box, x: 9000 });
    one.came(["old", "near"]);
    expect(told).toEqual([]);
    one.came(["far"]);
    one.came(["farther"]);
    look(2000);
    expect(told).toEqual(["far", "far,farther"]);
    look(8500);
    look(0);
    expect(told).toEqual(["far", "far,farther", null]);
  });

  test("are said no more once they left, and one brought back has not arrived", () => {
    const { one, places, told } = arrivals();
    places.set("far", { ...box, x: 5000 });
    one.came(["far"]);
    places.delete("far");
    one.look();
    places.set("far", { ...box, x: 5000 });
    one.came(["far"]);
    expect(told).toEqual(["far", null]);
  });
});
