import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { Texture } from "pixi.js";
import type { BoardObject } from "../../src/model/board-item";
import { DrawingLayer } from "../../src/render/drawing-layer";
import { FrameLayer } from "../../src/render/frame-layer";
import type { Gpu } from "../../src/render/gpu";
import { Pile } from "../../src/render/pile";
import type { Drawing, Frame } from "../../src/render/scene";
import type { Shade } from "../../src/render/shade";
import { StillLayer } from "../../src/render/still-layer";
import type { Still } from "../../src/render/tiles";
import { place } from "../tools/boards";

const SIZE = { width: 1000, height: 800, dpr: 1 };
const shade = { ramp: Texture.EMPTY, plain: Texture.EMPTY } as unknown as Shade;
const { document: before } = globalThis;

beforeAll(() => {
  const nothing = () => {};
  const ink = {
    ...{ font: "", measureText: (text: string) => ({ width: 50 * text.length }) },
    ...{ scale: nothing, beginPath: nothing, roundRect: nothing, fill: nothing },
  };
  const page = { createElement: () => ({ getContext: () => ink }) };
  globalThis.document = page as unknown as Document;
});
afterAll(() => {
  globalThis.document = before;
});

function stills(pile = new Pile(), onNeedsFrame = () => {}) {
  return new StillLayer({
    gpu: { renderer: null } as unknown as Gpu,
    pile,
    shade,
    source: { load: () => new Promise(() => {}) },
    memory: 0,
    blank: 0,
    onNeedsFrame,
  });
}

const words = (x: number, more: Partial<Still> = {}): Still & { order: number } => ({
  id: "words",
  version: "1",
  pictures: [],
  writing: { size: 20, ink: 0, runs: [] },
  ...{ x, y: 100, w: 200, h: 40, order: 1 },
  ...more,
});

test("words written anew as they leave the view are not left where they were", () => {
  const layer = stills();
  const held = new Map<string, Still>();
  spyOn(layer, "put").mockImplementation((still) => held.set(still.id, still));
  spyOn(layer, "remove").mockImplementation((id) => held.delete(id));
  const drawings = new DrawingLayer({
    pile: new Pile(),
    stills: layer,
    shade,
    faces: { plain: { family: "p" }, hand: { family: "h" }, code: { family: "c" } },
    onNeedsFrame: () => {},
  });
  const note = (x: number, wordsInk: number): Drawing => ({
    object: {
      ...{ id: "note", typeName: "object", kind: "note", text: "one", color: null, parentId: null },
      ...place(x, 100, 60, 25),
    } as BoardObject,
    order: 0,
    ink: 0,
    wordsInk,
  });
  const camera = { x: 0, y: 0, zoom: 1 };
  drawings.put(note(100, 0));
  drawings.place(camera, SIZE);
  expect([...held.values()].map(({ x }) => x)).toEqual([90]);
  // Dragged off a dark card, by someone else, in one change.
  drawings.put(note(9000, 0xffffff));
  drawings.place(camera, SIZE);
  expect(held.size).toBe(0);
  drawings.place({ x: 8900, y: 0, zoom: 1 }, SIZE);
  expect([...held.values()].map(({ x }) => x)).toEqual([8990]);
});

test("words too small to be read cost no look at the board as they are dragged", () => {
  const layer = stills();
  const looks = spyOn(layer.store, "look");
  const afar = { x: 0, y: 0, zoom: 0.05 };
  layer.put(words(100), true);
  layer.place(afar, SIZE);
  for (const x of [200, 300, 400]) {
    layer.put(words(x), true);
    layer.place(afar, SIZE);
  }
  expect(looks).toHaveBeenCalledTimes(1);
});

test("whether words are drawn depends on the zoom alone, never on where it came from", () => {
  const layer = stills();
  const asked = () => [...(looks.mock.lastCall?.[0] ?? [])].length;
  const looks = spyOn(layer.store, "look");
  layer.put(words(100), true);
  // Either side of three pixels a letter, between the same two levels.
  layer.place({ x: 0, y: 0, zoom: 0.14 }, SIZE);
  layer.place({ x: 0, y: 0, zoom: 0.24 }, SIZE);
  const slowly = asked();
  layer.place({ x: 0, y: 0, zoom: 1 }, SIZE);
  layer.place({ x: 0, y: 0, zoom: 0.24 }, SIZE);
  expect(slowly).toBe(asked());
});

test("a screen with no image yet darkens the section it stands on, whatever that one's colour", () => {
  const pile = new Pile();
  const layer = stills(pile);
  layer.setBlank(0x71717a);
  layer.put({ id: "one", version: "1", pictures: [], ...{ x: 0, y: 0, w: 390, h: 844, order: 1 } });
  const drawn = () => {
    layer.place({ x: 0, y: 0, zoom: 0.02 }, SIZE);
    const [sprite] = pile.view.children[0]?.children ?? [];
    return { tint: sprite?.tint, isLaidOver: (sprite?.alpha ?? 1) < 1 };
  };
  expect(drawn()).toEqual({ tint: 0x71717a, isLaidOver: true });
  // The hole its live page shows through lets nothing of the board stay.
  layer.setLive(new Set(["one"]));
  expect(drawn()).toEqual({ tint: 0xffffff, isLaidOver: false });
});

test("a screen's image fades over its live page as it opens, and is back at once as it closes", () => {
  const now = spyOn(performance, "now").mockReturnValue(1000);
  let asked = 0;
  const pile = new Pile();
  const layer = stills(pile, () => {
    asked++;
  });
  const picture = { url: "one.webp", width: 390 };
  const one = { id: "one", version: "1", pictures: [picture] };
  layer.put({ ...one, ...{ x: 0, y: 0, w: 390, h: 844, order: 1 } });
  const place = () => {
    asked = 0;
    layer.place({ x: 0, y: 0, zoom: 1 }, SIZE);
    return asked > 0;
  };
  place();
  layer.setLive(new Set(["one"]));
  expect(place()).toBe(true);
  now.mockReturnValue(1100);
  expect(place()).toBe(true);
  now.mockReturnValue(1200);
  expect(place()).toBe(false);
  layer.setLive(new Set());
  expect(place()).toBe(false);
  now.mockRestore();
});

test("only the sections in view are in the pile, each with the corner its zoom gives it", () => {
  const pile = new Pile();
  const layer = new FrameLayer(pile);
  const frame = (id: string, x: number): Frame => ({
    ...{ id, kind: "section", name: id, fill: 1, pill: 1, pillInk: 0, band: 0, order: x },
    ...{ x, y: 0, w: 400, h: 400 },
  });
  const seen = () =>
    pile.view.children.flatMap((part) =>
      part.children.map(({ position, scale }) => ({ x: position.x, scale: scale.x })),
    );
  layer.put(frame("near", 0));
  layer.put(frame("far", 20_000));
  expect(seen()).toEqual([]);
  layer.place({ x: 0, y: 0, zoom: 1 }, SIZE);
  const [near] = seen();
  expect(seen()).toEqual([{ x: 0, scale: near?.scale ?? 0 }]);
  // A zoom within the same doubling sizes it anew; what comes in view then has the same corner.
  layer.place({ x: 0, y: 0, zoom: 0.8 }, SIZE);
  expect(seen()[0]?.scale).toBeCloseTo((near?.scale ?? 0) / 0.8);
  layer.place({ x: 20_000, y: 0, zoom: 0.8 }, SIZE);
  expect(seen()).toEqual([{ x: 20_000, scale: expect.closeTo((near?.scale ?? 0) / 0.8) }]);
  // Moved away, by whoever: it leaves the pile, and comes back to it.
  layer.put(frame("far", 90_000));
  expect(seen()).toEqual([]);
  layer.put(frame("near", 20_100));
  expect(seen().map(({ x }) => x)).toEqual([20_100]);
  layer.remove("near");
  expect(seen()).toEqual([]);
});
