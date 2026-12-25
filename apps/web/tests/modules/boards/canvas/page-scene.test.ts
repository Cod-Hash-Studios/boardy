import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { ranksOf } from "../../../../src/modules/boards/canvas/page-ranks";
import {
  PageScene,
  picturesOf,
  type Tints,
} from "../../../../src/modules/boards/canvas/page-scene";
import type { PageSnapshot, ScreenPlace } from "../../../../src/modules/boards/engine/page-store";
import { placeholderPage } from "../../../../src/modules/boards/engine/placeholder-page";

const TINTS: Tints = {
  level: (depth) => depth,
  title: 7,
  titleOn: () => 8,
  worn: (own, depth, kind) =>
    Number.parseInt(own.slice(1), 16) + depth + (kind === "zone" ? 100 : 200),
};

const PAGE = placeholderPage({
  screens: 40,
  sections: 20,
  previewUrl: (id) => `/previews/${id}.png?signed=1`,
});

const withScreens = (page: PageSnapshot, screens: Iterable<ScreenPlace>): PageSnapshot => ({
  ...page,
  screens: new Map([...screens].map((screen) => [screen.id, screen])),
});

const first = <T>(all: Iterable<T>): T => {
  for (const one of all) return one;
  throw new Error("nothing in it");
};

/** A canvas that is told of a page, then of the same page as it becomes. */
function told(pile = ranksOf) {
  const scene = new PageScene();
  return (page: PageSnapshot, mark = "") =>
    scene.changesTo(page, pile(page), TINTS, ({ name }) => ({ name: name + mark, nameEnd: 0 }));
}

const frameOf = (page: PageSnapshot, of: string) => told()(page).frames.find(({ id }) => id === of);

describe("a page as the canvas is told of it", () => {
  test("holds every zone, section and screen, and no drawn object", () => {
    const node = first(PAGE.nodes.values());
    const drawn = { ...node, id: "note", kind: "object" as const };
    const page = { ...PAGE, nodes: new Map([...PAGE.nodes, ["note", drawn]]) };
    const { frames, screens, removed } = told()(page);
    expect(frames.map(({ id }) => id)).toEqual([...PAGE.nodes.keys()]);
    expect(screens.map(({ id }) => id)).toEqual([...PAGE.screens.keys()]);
    expect(removed).toEqual([]);
  });

  test("fills a section by how many hold it, and one with a colour of its own in that colour", () => {
    const deep = [...PAGE.nodes.values()].find(
      ({ parentId }) => parentId && PAGE.nodes.get(parentId)?.parentId,
    );
    if (!deep) throw new Error("no section in a section");
    const nodes = new Map(PAGE.nodes).set(deep.id, { ...deep, color: "#010000" });
    expect(frameOf(PAGE, deep.id)?.fill).toBe(2);
    expect(frameOf({ ...PAGE, nodes }, deep.id)?.fill).toBe(0x010000 + 2 + 200);
  });

  test("writes a name on its section's grey, or on its own colour, in a band that nothing stands in", () => {
    const section = [...PAGE.nodes.values()].find(({ kind }) => kind === "section");
    if (!section) throw new Error("no section");
    const { x, y } = section;
    const made = (color: string | null, held: number) => {
      const own = { ...section, parentId: null, color };
      const screen = { ...first(PAGE.screens.values()), parentId: section.id, x, y: y + held };
      const page = { ...PAGE, nodes: new Map([[own.id, own]]) };
      return frameOf(withScreens(page, [screen]), own.id);
    };
    expect(made(null, 400)).toMatchObject({ pill: 0, pillInk: 7, band: 320 });
    expect(made("#010000", 100)).toMatchObject({ pill: 0x010000, pillInk: 8, band: 0 });
  });

  test("a node that holds itself, by a page badly written, is held by none", () => {
    const zone = first(PAGE.nodes.values());
    const nodes = new Map([[zone.id, { ...zone, parentId: zone.id }]]);
    expect(frameOf({ ...PAGE, nodes }, zone.id)?.fill).toBe(0);
  });
});

describe("what a page read again changes", () => {
  const ranks = ranksOf(PAGE);
  const changed = (page: PageSnapshot, mark?: string) => {
    const change = told(() => ranks);
    change(PAGE);
    return change(page, mark);
  };

  test("nothing when only the addresses were signed again", () => {
    const signed = [...PAGE.screens.values()].map((screen) => ({
      ...screen,
      previewUrl: `/previews/${screen.id}.png?signed=2`,
    }));
    expect(changed(withScreens(PAGE, signed))).toEqual({ frames: [], screens: [], removed: [] });
  });

  test("one screen when one arrived", () => {
    const arrived = { ...first(PAGE.screens.values()), id: "new", x: 9000 };
    const { frames, screens, removed } = changed(
      withScreens(PAGE, [...PAGE.screens.values(), arrived]),
    );
    expect(screens.map(({ id }) => id)).toEqual(["new"]);
    expect([frames, removed]).toEqual([[], []]);
  });

  test("the screen moved, drawn again, or given its first image; the one that left", () => {
    const [moved, drawn, imaged, left, ...rest] = [...PAGE.screens.values()];
    if (!moved || !drawn || !imaged || !left) throw new Error("too few screens");
    const { screens, removed } = changed(
      withScreens(PAGE, [
        { ...moved, x: moved.x + 1 },
        { ...drawn, previewVersion: "drawn since" },
        { ...imaged, largeUrl: "/large.png" },
        ...rest,
      ]),
    );
    expect(screens.map(({ id }) => id)).toEqual([moved.id, drawn.id, imaged.id]);
    expect(removed).toEqual([left.id]);
  });

  test("every screen whose name is written otherwise, the page being the same", () => {
    const { frames, screens } = changed(PAGE, " · by the agent");
    expect([frames.length, screens.length]).toEqual([0, PAGE.screens.size]);
    expect(first(screens).name).toEndWith(" · by the agent");
  });
});

test("a canvas told of each change holds what it would be told of the page alone, once each", () => {
  const nodes = [...PAGE.nodes.values()];
  const screens = [...PAGE.screens.values()];
  const step = fc.record({
    kind: fc.constantFrom("move", "color", "gone", "back", "screen", "last", "signed"),
    nth: fc.nat(),
    x: fc.integer({ min: 0, max: 900 }),
  });
  fc.assert(
    fc.property(fc.array(step, { maxLength: 12 }), (steps) => {
      const change = told();
      const held = new Map<string, unknown>();
      const tell = (page: PageSnapshot) => {
        const { frames, screens: drawn, removed } = change(page);
        for (const id of removed) expect(held.delete(id)).toBe(true);
        for (const one of [...frames, ...drawn]) {
          expect(held.get(one.id)).not.toEqual(one);
          held.set(one.id, one);
        }
        const alone = told()(page);
        const all = [...alone.frames, ...alone.screens];
        expect(held.size).toBe(all.length);
        for (const one of all) expect(held.get(one.id)).toEqual(one);
      };
      let page = PAGE;
      tell(page);
      for (const { kind, nth, x } of steps) {
        const node = nodes[nth % nodes.length];
        const screen = screens[nth % screens.length];
        if (!node || !screen) return;
        const now = { nodes: new Map(page.nodes), screens: new Map(page.screens) };
        if (kind === "move") now.nodes.set(node.id, { ...node, x });
        if (kind === "color") now.nodes.set(node.id, { ...node, color: "#123456" });
        if (kind === "gone") now.nodes.delete(node.id);
        if (kind === "back") now.nodes.set(node.id, node);
        if (kind === "screen") now.screens.set(screen.id, { ...screen, x });
        // Read again in another order: as last as it was.
        if (kind === "last" && now.screens.delete(screen.id)) now.screens.set(screen.id, screen);
        if (kind === "signed") now.screens.set(screen.id, { ...screen, previewUrl: `/p?${x}` });
        page = { ...PAGE, ...now };
        tell(page);
      }
    }),
    { numRuns: 40 },
  );
});

describe("a screen's images", () => {
  const urls = { thumbUrl: "/t", previewUrl: "/s", largeUrl: "/l" };

  test("are as wide as the API draws them", () => {
    expect(picturesOf({ w: 390, h: 844, ...urls }).map(({ width }) => width)).toEqual([
      192, 640, 1280,
    ]);
  });

  test("a tall page's small one is narrower", () => {
    const [, small] = picturesOf({ w: 1440, h: 14_400, ...urls });
    expect(small?.width).toBeCloseTo(Math.sqrt(150_000));
  });

  test("a wide one's sharp image is twice its width, a long page's narrower", () => {
    const sharpOf = (h: number) => picturesOf({ w: 1440, h, ...urls, sharpUrl: "/x" }).at(-1);
    expect(sharpOf(900)).toEqual({ size: "sharp", width: 2880, url: "/x" });
    expect(sharpOf(7200)?.width).toBeCloseTo(2000);
  });

  test("only those there are", () => {
    expect(picturesOf({ w: 390, h: 844, previewUrl: null, thumbUrl: "/t" })).toHaveLength(1);
  });
});
