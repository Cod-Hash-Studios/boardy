import { afterEach, describe, expect, test } from "bun:test";
import { openEditor } from "@app/canvas/board-editor";
import { type Bounds, holds } from "@app/canvas/geometry/bounds";
import type { BoardItem } from "@app/canvas/model/board-item";
import { RecordStore } from "@app/canvas/model/record-store";
import fc from "fast-check";
import { laidIn, Minimap } from "../../../../src/modules/boards/canvas/minimap";
import type { PageSnapshot, ScreenPlace } from "../../../../src/modules/boards/engine/page-store";

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0).reverse()) close();
  document.body.replaceChildren();
});

const screenAt = (id: string, box: Bounds): ScreenPlace => ({
  id,
  parentId: null,
  name: id,
  url: null,
  previewUrl: null,
  version: "1",
  previewVersion: null,
  byAgent: false,
  ...box,
});
const pageOf = (...screens: ScreenPlace[]): PageSnapshot => ({
  pageId: "page",
  revision: 1,
  nodes: new Map(),
  screens: new Map(screens.map((screen) => [screen.id, screen])),
});

const side = fc.integer({ min: 1, max: 50_000 });
const place = fc.integer({ min: -50_000, max: 50_000 });
const box = fc.record({ x: place, y: place, w: side, h: side });

test("the page and the view are both whole on the map, wherever the view went", () => {
  fc.assert(
    fc.property(box, box, (page, view) => {
      const map = { width: 240, height: 160 };
      const { x, y, scale } = laidIn(page, view, map);
      // Its sums are floating ones: the last side may fall a rounding past the map's.
      const whole = { x: -0.01, y: -0.01, w: map.width + 0.02, h: map.height + 0.02 };
      for (const { w, h, ...at } of [page, view]) {
        const laid = { x: at.x * scale + x, y: at.y * scale + y, w: w * scale, h: h * scale };
        expect(holds(whole, laid)).toBe(true);
      }
    }),
  );
});

/** The page below, its air about it. */
const PAGE = { x: -480, y: -480, w: 12_960, h: 1760 };
const LAID = laidIn(PAGE, PAGE, { width: 240, height: 160 });

/** A page of two screens, 10,000 apart, on a map of 240 by 160, the view on the first. */
function setUp() {
  const page = pageOf(
    screenAt("first", { x: 0, y: 0, w: 1000, h: 800 }),
    screenAt("last", { x: 11_000, y: 0, w: 1000, h: 800 }),
  );
  const store = new RecordStore<BoardItem>();
  const items = [...page.screens.values()].map(
    ({ id, name, x, y, w, h }): BoardItem => ({
      typeName: "screen",
      parentId: null,
      ...{ id, name, x, y, w, h },
    }),
  );
  store.transact(() => store.put(items), "remote");
  const { editor, close } = openEditor({
    store,
    newId: () => "new",
    names: { zone: "Zone", section: "Section" },
  });
  editor.setSize({ width: 1000, height: 800 });
  editor.look({ x: 0, y: 0, zoom: 1 });
  const map = document.createElement("div");
  const view = document.createElement("div");
  const canvas = document.createElement("canvas");
  map.append(canvas, view);
  document.body.append(map);
  Object.defineProperties(map, {
    clientWidth: { value: 240 },
    clientHeight: { value: 160 },
    setPointerCapture: { value: () => {} },
  });
  const steps: number[] = [];
  const minimap = new Minimap({
    map,
    canvas,
    view,
    host: document.body,
    editor,
    items: () => store.values(),
    page: () => page,
    ranks: () => new Map(),
    look: (camera) => editor.look(camera),
    onStep: (count) => steps.push(count),
  });
  closing.push(close, () => minimap.close());
  minimap.follow();
  const point = (type: string, x: number, y: number, on: Element = map) =>
    on.dispatchEvent(
      new PointerEvent(type, { bubbles: true, isPrimary: true, clientX: x, clientY: y }),
    );
  const press = (key: string, more: KeyboardEventInit = {}) =>
    map.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true, ...more }));
  return { editor, map, view, steps, point, press };
}

describe("the view on the map", () => {
  test("a press brings it there, and it goes on under the pointer until let go", () => {
    const { editor, map, point } = setUp();
    const { scale } = LAID;
    // The middle of the map is the middle of the page.
    point("pointerdown", 120, 80);
    expect([editor.camera.x + 500, editor.camera.y + 400].map(Math.round)).toEqual([6000, 400]);
    point("pointermove", 120 + 1000 * scale, 80);
    expect(Math.round(editor.camera.x + 500)).toBe(7000);
    map.dispatchEvent(new PointerEvent("lostpointercapture"));
    point("pointermove", 0, 0);
    expect(Math.round(editor.camera.x + 500)).toBe(7000);
    expect(editor.camera.zoom).toBe(1);
  });

  test("grabbed, it moves from where it was, by as much as the pointer", () => {
    const { editor, view, point } = setUp();
    const { scale } = LAID;
    point("pointerdown", 12, 76, view);
    expect(editor.camera.x).toBe(0);
    point("pointermove", 12 + 2000 * scale, 76);
    expect(Math.round(editor.camera.x)).toBe(2000);
    expect(Math.round(editor.camera.y)).toBe(0);
  });

  test("the arrows move it by a tenth, with Shift whole, and what it then holds is told", () => {
    const { editor, steps, press } = setUp();
    press("ArrowRight");
    expect(editor.camera).toEqual({ x: 100, y: 0, zoom: 1 });
    press("ArrowDown", { shiftKey: true });
    expect(editor.camera).toEqual({ x: 100, y: 800, zoom: 1 });
    expect(steps).toEqual([1, 0]);
    // The board's own keys are left to it.
    expect(press("v")).toBe(true);
    expect(press("ArrowLeft", { metaKey: true })).toBe(true);
    expect(editor.camera.x).toBe(100);
  });
});
