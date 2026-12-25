import { describe, expect, test } from "bun:test";
import type { Slot } from "../../src/render/sheet-packer";
import {
  BYTES_PER_SHEET,
  type TiledStill,
  type TileSource,
  TileStore,
} from "../../src/render/tile-store";
import type { TileRequest } from "../../src/render/tiles";

/** A screen whose widest image fills four whole tiles across and four down: a sheet by itself. */
function screen(id: string, x: number): TiledStill {
  const pictures = [{ url: `/${id}`, width: 2040 }];
  return {
    still: { id, version: "1", x, y: 0, w: 2040, h: 2040, pictures },
    tiles: new Map(),
    wanted: null,
  };
}

interface FakeImage {
  readonly width: number;
  readonly height: number;
  closed: boolean;
  close(): void;
}

function setUp(sheets: number, answer: (request: TileRequest) => boolean = () => true) {
  const asked: TileRequest[] = [];
  const images: FakeImage[] = [];
  const written = new Set<Slot>();
  let opened = 0;
  let writes = 0;
  const source: TileSource = {
    async load(request) {
      asked.push(request);
      if (!answer(request)) return null;
      const image: FakeImage = {
        width: request.width,
        height: request.height,
        closed: false,
        close() {
          this.closed = true;
        },
      };
      images.push(image);
      return image as unknown as ImageBitmap;
    },
  };
  const store = new TileStore({
    source,
    memory: sheets * BYTES_PER_SHEET,
    sheets: {
      open: () => opened++,
      write: (_sheet, slot) => {
        writes++;
        written.add(slot);
      },
      release: (slot) => written.delete(slot),
    },
    onChange: () => {},
    onArrival: () => {},
    onRetry: () => {},
  });
  /** Until nothing more arrives. Writes are counted, not what is held: a tile that takes another's place leaves as many. */
  const settle = async () => {
    for (let quiet = 0; quiet < 3; ) {
      const before = asked.length + writes;
      await new Promise((resolve) => setTimeout(resolve, 0));
      store.write();
      quiet = asked.length + writes === before ? quiet + 1 : 0;
    }
  };
  return { store, asked, images, written, settle, opened: () => opened };
}

const readyOf = (entry: TiledStill, level: number) =>
  [...(entry.tiles.get(level)?.held.values() ?? [])].filter((tile) => tile.state === "ready");
const over = (x: number) => ({ x, y: 0, w: 2040, h: 2040 });

describe("the tiles held", () => {
  test("each screen's first image comes before any screen's sharp one", async () => {
    const { store, asked, settle } = setUp(4);
    store.look([screen("a", 0), screen("b", 3000)], { x: 0, y: 0, w: 6000, h: 2040 }, 1);
    await settle();
    expect(
      asked
        .slice(0, 2)
        .map((request) => request.still.id)
        .sort(),
    ).toEqual(["a", "b"]);
    expect(asked.slice(0, 2).every((request) => request.width <= 66)).toBe(true);
  });

  test("never take more than the memory given, the unneeded giving way", async () => {
    const { store, written, settle, opened } = setUp(2);
    const screens = Array.from({ length: 6 }, (_, i) => screen(`s${i}`, i * 3000));
    for (const one of screens) {
      store.look([one], over(one.still.x), 1);
      await settle();
      expect(readyOf(one, 0)).toHaveLength(16);
    }
    expect(opened()).toBe(2);
    expect(store.memory).toBe(2 * BYTES_PER_SHEET);
    expect(written.size).toBeLessThanOrEqual(2 * 16 + 6);
  });

  test("what the view needs never gives way to more of it: the rest waits", async () => {
    const { store, settle, images } = setUp(1);
    const both = [screen("a", 0), screen("b", 2040)];
    store.look(both, { x: 0, y: 0, w: 4080, h: 2040 }, 1);
    await settle();
    expect(store.full).toBe(true);
    const held = both.flatMap((one) => readyOf(one, 0));
    expect(held.length).toBeGreaterThan(8);
    // Nothing is left holding memory unseen: what found no place is closed too.
    expect(images.every((image) => image.closed)).toBe(true);
  });

  test("a stand-in still drawn gives way to what the view needs, after all the rest", async () => {
    const { store, settle } = setUp(2);
    const [a, b, c] = [screen("a", 0), screen("b", 3000), screen("c", 6000)];
    store.look([a], over(0), 1);
    await settle();
    store.look([b], over(3000), 1);
    await settle();
    for (const tile of readyOf(a, 0)) tile.shown = true;
    store.look([c], over(6000), 1);
    await settle();
    expect(readyOf(c, 0)).toHaveLength(16);
    // The other screen went whole first; a row of this one made room for a small first image.
    expect(readyOf(b, 0)).toHaveLength(0);
    expect(readyOf(a, 0).length).toBeGreaterThanOrEqual(12);
    for (const tile of readyOf(c, 0)) tile.shown = true;
    store.look([b], over(3000), 1);
    await settle();
    expect(readyOf(b, 0)).toHaveLength(16);
    expect(store.full).toBe(false);
  });

  test("one frame writes no more than a few of a board seen whole, and the others follow", async () => {
    const { store, written } = setUp(4);
    const board = Array.from({ length: 200 }, (_, i) => screen(`s${i}`, i * 3000));
    store.look(board, { x: 0, y: 0, w: 600_000, h: 2040 }, 0.03);
    const perFrame: number[] = [];
    while (store.pending > 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const before = written.size;
      store.write();
      perFrame.push(written.size - before);
    }
    expect(Math.max(...perFrame)).toBe(32);
    expect(written.size).toBe(200);
  });

  test("a screen seen again is not asked for again", async () => {
    const { store, asked, settle } = setUp(3);
    const [a, b] = [screen("a", 0), screen("b", 3000)];
    store.look([a], over(0), 1);
    await settle();
    store.look([b], over(3000), 1);
    await settle();
    const before = asked.length;
    store.look([a], over(0), 1);
    await settle();
    expect(asked).toHaveLength(before);
    expect(readyOf(a, 0)).toHaveLength(16);
  });

  test("an image that could not be had is not asked for at each look", async () => {
    const { store, asked, settle } = setUp(1, () => false);
    const one = screen("a", 0);
    store.look([one], over(0), 1);
    await settle();
    const before = asked.length;
    store.look([one], over(0), 1);
    await settle();
    expect(asked).toHaveLength(before);
    store.close();
  });

  test("a screen forgotten gives back every place, and what loads for it is let go", async () => {
    const { store, written, images, settle } = setUp(1);
    const one = screen("a", 0);
    store.look([one], over(0), 1);
    await settle();
    store.look([one], over(0), 0.5);
    store.forget(one);
    await settle();
    expect(written.size).toBe(0);
    expect(images.every((image) => image.closed)).toBe(true);
  });
});
