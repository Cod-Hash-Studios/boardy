import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import {
  AgentCamera,
  CALM_MS,
  GATHER_MS,
} from "../../../../src/modules/boards/canvas/agent-camera";
import type { Rect } from "../../../../src/modules/boards/engine/changes";

/** The board's view: 1000 by 1000 of its pixels, from its origin. */
const VIEW = { x: 0, y: 0, w: 1000, h: 1000 };
const NEAR = { x: 100, y: 100, w: 390, h: 844 };
const FAR = { x: 9000, y: 0, w: 390, h: 844 };
const LONG = { x: 20_000, y: 0, w: 1280, h: 6000 };
const PART = { x: 20_100, y: 4000, w: 600, h: 200 };
const FARTHER = { x: 9500, y: 0, w: 390, h: 844 };

let now = 0;
const pass = (ms: number) => {
  now += ms;
  jest.advanceTimersByTime(ms);
};
beforeEach(() => {
  now = 100_000;
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

function setUp(over: { isFree?: boolean; isStill?: boolean } = {}) {
  const places = new Map<string, Rect>([
    ["near", NEAR],
    ["far", FAR],
    ["farther", FARTHER],
    ["long", LONG],
    ...Array.from({ length: 20 }, (_, n) => [`s${n}`, { ...FAR, y: n * 1000 }] as const),
  ]);
  const state = {
    isFree: true,
    isStill: false,
    told: "",
    zoom: 0.4,
    part: null as Rect | null,
    view: VIEW,
    ...over,
  };
  const gone: Rect[] = [];
  const offers: boolean[] = [];
  let stops = 0;
  const camera = new AgentCamera({
    placeOf: (id) => places.get(id),
    view: () => state.view,
    zoom: () => state.zoom,
    partOf: (id) => (id === "long" ? Promise.resolve(state.part) : null),
    isFree: () => state.isFree,
    isStill: () => state.isStill,
    isTold: (id) => id === state.told,
    go: (box) => gone.push(box),
    stop: () => stops++,
    offer: (isOffered) => offers.push(isOffered),
    now: () => now,
  });
  return { camera, state, gone, offers, stops: () => stops };
}

test("writes close together are one look that holds them all, with a margin", () => {
  const { camera, gone } = setUp();
  camera.wrote(["far"]);
  pass(GATHER_MS / 2);
  camera.wrote(["farther"]);
  expect(gone).toEqual([]);
  pass(GATHER_MS);
  expect(gone).toHaveLength(1);
  const [box] = gone as [Rect];
  expect(box.x).toBeLessThan(FAR.x);
  expect(box.x + box.w).toBeGreaterThan(FARTHER.x + FARTHER.w);
  expect(box.h).toBeGreaterThan(FAR.h);
});

test("a screen well in view moves nothing, one too small to read does", () => {
  const { camera, state, gone, offers } = setUp();
  camera.wrote(["near"]);
  pass(GATHER_MS);
  expect([gone, offers]).toEqual([[], []]);
  state.view = { x: -10_000, y: -10_000, w: 20_000, h: 20_000 };
  camera.wrote(["near"]);
  pass(GATHER_MS);
  expect(gone).toHaveLength(1);
});

test("the person's gesture stops it where it is, and it takes the view back only after a calm", () => {
  const { camera, gone, offers, stops } = setUp();
  camera.wrote(["far"]);
  pass(GATHER_MS);
  camera.touched();
  expect(stops()).toBe(1);
  for (let n = 0; n < 10; n++) {
    camera.wrote(["farther"]);
    pass(GATHER_MS * 2);
  }
  expect(gone).toHaveLength(1);
  // Offered once, however much is written.
  expect(offers).toEqual([true]);
  pass(CALM_MS);
  // Nothing moves of what was written meanwhile: the next write does.
  expect(gone).toHaveLength(1);
  camera.wrote(["far"]);
  pass(GATHER_MS);
  expect(gone).toHaveLength(2);
  expect(offers.at(-1)).toBe(false);
});

test("asked to follow, it goes to what was missed and on with the next", () => {
  const { camera, gone, offers } = setUp();
  camera.touched();
  camera.wrote(["far"]);
  pass(GATHER_MS);
  expect([gone.length, offers]).toEqual([0, [true]]);
  camera.touched();
  camera.follow();
  expect(gone).toHaveLength(1);
  expect(offers.at(-1)).toBe(false);
  pass(5000);
  camera.wrote(["farther"]);
  pass(GATHER_MS);
  expect(gone).toHaveLength(2);
});

test("never while the person selects, edits or types, nor with movement reduced, nor once turned off", () => {
  const busy = setUp({ isFree: false });
  busy.camera.wrote(["far"]);
  pass(GATHER_MS);
  expect([busy.gone.length, busy.offers]).toEqual([0, [true]]);
  // A screen that arrived has its own word.
  busy.state.told = "farther";
  busy.camera.rested();
  const still = setUp({ isStill: true });
  still.camera.wrote(["far"]);
  pass(GATHER_MS);
  expect([still.gone, still.offers]).toEqual([[], []]);
  const off = setUp();
  off.camera.set(false);
  off.camera.wrote(["far"]);
  pass(GATHER_MS);
  expect([off.gone, off.offers]).toEqual([[], []]);
});

test("a look lasts before the next, and a change of the whole page shows no part of it", () => {
  const { camera, gone } = setUp();
  camera.wrote(["far"]);
  pass(GATHER_MS);
  camera.wrote(["farther"]);
  pass(GATHER_MS);
  expect(gone).toHaveLength(1);
  pass(5000);
  expect(gone).toHaveLength(2);
  camera.wrote(Array.from({ length: 20 }, (_, n) => `s${n}`));
  pass(10_000);
  expect(gone).toHaveLength(2);
});

test("what was missed is offered no more once seen, or a while after", () => {
  const { camera, state, offers } = setUp();
  camera.touched();
  camera.wrote(["far"]);
  pass(GATHER_MS);
  state.view = { x: 8800, y: 0, w: 1000, h: 1000 };
  camera.rested();
  expect(offers).toEqual([true, false]);
  state.view = VIEW;
  camera.wrote(["far"]);
  pass(GATHER_MS);
  pass(60_000);
  expect(offers).toEqual([true, false, true, false]);
});

const told = async () => {
  for (let n = 0; n < 4; n++) await Promise.resolve();
};

test("of a long page, the view goes to what changed: at once when its page says where, else once it is laid", async () => {
  const { camera, state, gone } = setUp();
  state.part = PART;
  camera.wrote(["long"]);
  pass(GATHER_MS);
  await told();
  expect(gone).toHaveLength(1);
  expect(gone[0]?.h).toBeLessThan(400);
  expect(gone[0]?.y).toBeLessThan(PART.y);
  pass(5000);
  // Its page not there yet: the screen whole, then its part.
  state.part = null;
  camera.wrote(["long"]);
  pass(GATHER_MS);
  await told();
  expect(gone[1]?.h).toBeGreaterThan(LONG.h);
  state.part = PART;
  pass(2000);
  await told();
  expect(gone[2]?.h).toBeLessThan(400);
});

test("a gesture on the way keeps the view from the part too, and a part being read moves nothing", async () => {
  const { camera, state, gone } = setUp();
  camera.wrote(["long"]);
  pass(GATHER_MS);
  await told();
  expect(gone).toHaveLength(1);
  state.part = PART;
  camera.touched();
  pass(5000);
  await told();
  expect(gone).toHaveLength(1);
  const reading = setUp();
  reading.state.part = PART;
  reading.state.zoom = 1;
  reading.state.view = { x: 20_000, y: 3800, w: 1300, h: 800 };
  reading.camera.wrote(["long"]);
  pass(GATHER_MS);
  await told();
  expect([reading.gone, reading.offers]).toEqual([[], []]);
});
