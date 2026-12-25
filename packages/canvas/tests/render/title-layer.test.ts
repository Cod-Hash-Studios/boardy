import { afterAll, beforeAll, expect, test } from "bun:test";
import { Container } from "pixi.js";
import type { Lettering } from "../../src/render/lettering";
import type { Frame } from "../../src/render/scene";
import { TitleLayer } from "../../src/render/title-layer";

const { document: before } = globalThis;
beforeAll(() => {
  const ink = { scale() {}, beginPath() {}, roundRect() {}, fill() {} };
  const page = { createElement: () => ({ getContext: () => ink }) };
  globalThis.document = page as unknown as Document;
});
afterAll(() => {
  globalThis.document = before;
});

const LETTER = 10;

function layer(frames: readonly Partial<Frame>[], zoom = 1) {
  const lettering = {
    measure: (text: string) => LETTER * text.length,
    write: (_text: string, _ink: number, was?: Container) => was ?? new Container(),
    drop: (words: Container) => words.destroy(),
  };
  const titles = new TitleLayer(lettering as unknown as Lettering, { screenTitle: 0 }, 1);
  frames.forEach((one, order) => {
    const look = { kind: "section" as const, fill: 0, pill: 0, pillInk: 0, band: 320 };
    const frame = { ...look, id: `${order}`, name: "Flow", order, x: 0, y: 100, w: 600, h: 400 };
    titles.put(`${order}`, { ...frame, ...one }, one.name ?? "Flow", { ...frame, ...one });
  });
  titles.place({ x: 0, y: 0, zoom }, { width: 1000, height: 800, dpr: 1 }, { x: 0, y: 0 });
  return titles;
}

const corner = (titles: TitleLayer, id: string) => {
  const place = titles.placeOf(id);
  return place && [place.x, place.y, place.w, place.h];
};

test("a section's name is inside its corner while its band has the room, and above it else", () => {
  expect(corner(layer([{}]), "0")).toEqual([8, 108, 58, 24]);
  expect(corner(layer([{ band: 0 }]), "0")).toEqual([0, 72, 58, 24]);
  expect(corner(layer([{ kind: "zone", band: 0 }]), "0")).toEqual([0, 70, 58, 24]);
  expect(corner(layer([{ y: 1000 }], 0.1), "0")).toEqual([0, 72, 58, 24]);
});

test("a name another one stands on is beside it, or left out; a press finds whose it is", () => {
  const at = { band: 0 };
  const titles = layer([at, { ...at, x: 10 }, { ...at, x: 10, w: 40, name: "A much longer name" }]);
  expect(corner(titles, "1")).toEqual([62, 72, 58, 24]);
  expect(corner(titles, "2")).toBeNull();
  expect([5, 60, 65, 400].map((x) => titles.nameAt({ x, y: 80 }))).toEqual(["0", null, "1", null]);
});

test("a screen's name stops short of what stands at the end of its line", () => {
  const titles = layer([]);
  const place = () =>
    titles.place({ x: 0, y: 0, zoom: 1 }, { width: 1000, height: 800, dpr: 1 }, { x: 0, y: 0 });
  const box = { x: 0, y: 200, w: 200, h: 500 };
  titles.put("home", box, "A name of thirty letters or so", null);
  place();
  expect(titles.placeOf("home")?.w).toBe(200);
  titles.put("home", box, "A name of thirty letters or so", null, 20);
  place();
  expect(titles.placeOf("home")?.w).toBeLessThanOrEqual(180);
  expect(titles.placeOf("home")?.w).toBeGreaterThan(150);
});

test("a screen's name is pressed above it", () => {
  const titles = layer([]);
  titles.put("home", { x: 20, y: 200, w: 300, h: 500 }, "home", null);
  titles.place({ x: 0, y: 0, zoom: 1 }, { width: 1000, height: 800, dpr: 1 }, { x: 0, y: 0 });
  expect([190, 210].map((y) => titles.nameAt({ x: 30, y }))).toEqual(["home", null]);
});
