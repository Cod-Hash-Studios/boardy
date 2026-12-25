import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Still } from "@app/canvas/render/tiles";
import { waitFor } from "@testing-library/react";
import type { FarCopy, NearCopy, NearKept } from "@/lib/kept-pictures";
import {
  type AheadScreen,
  type CopyStore,
  type FarPicture,
  KeptCopies,
  type ScreenPicture,
} from "../../../../src/modules/boards/canvas/kept-copies";
import { SignedPictures } from "../../../../src/modules/boards/canvas/signed-pictures";
import type { ScreenPlace } from "../../../../src/modules/boards/engine/page-store";

/** What a decoded image was read from, for a test that has no decoder. */
type Shown = ImageBitmap & { readonly from: string };

/** A canvas that knows what was drawn on it, and where: `from x,y w×h > left,top`. */
class Canvas {
  readonly #drawn: string[] = [];
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext() {
    return {
      drawImage: ({ from }: Shown, ...at: number[]) => {
        const [x, y, w, h, left, top] = at;
        this.#drawn.push(`${from} ${x},${y} ${w}×${h} > ${left},${top}`);
      },
    };
  }
  transferToImageBitmap() {
    return { from: `${this.width}×${this.height}: ${this.#drawn.join(" + ")}` };
  }
}

const real = globalThis.createImageBitmap;
const realCanvas = globalThis.OffscreenCanvas;
beforeEach(() => {
  globalThis.OffscreenCanvas = Canvas as unknown as typeof OffscreenCanvas;
  globalThis.createImageBitmap = (async (file: Blob) => {
    const from = await file.text();
    if (from === "unreadable") throw new Error("Not an image");
    return { from, close() {} } as Shown;
  }) as typeof createImageBitmap;
});
afterEach(() => {
  globalThis.createImageBitmap = real;
  globalThis.OffscreenCanvas = realCanvas;
});

const screenAt = (id: string, x: number, more: Partial<ScreenPlace> = {}): ScreenPlace => ({
  id,
  parentId: null,
  name: id,
  x,
  y: 0,
  w: 1280,
  h: 800,
  url: null,
  thumbUrl: `thumb/${id}`,
  previewUrl: `small/${id}`,
  largeUrl: `large/${id}`,
  version: "1",
  previewVersion: "1",
  drawing: "drawn-1",
  byAgent: false,
  ...more,
});

/** The machine's store in memory, a network that answers each address with itself, and what both heard. */
function setUp({
  near = {},
  far = {},
}: {
  near?: Record<string, NearCopy>;
  far?: Record<string, FarCopy>;
} = {}) {
  const kept = { near: new Map(Object.entries(near)), far: new Map(Object.entries(far)) };
  const pruned: ReadonlyMap<string, string>[] = [];
  const store: CopyStore = {
    far: async () => kept.far,
    near: async (screen) => kept.near.get(screen) ?? null,
    nearOf: async () =>
      new Map<string, NearKept>(
        [...kept.near].map(([id, { version, width, blob }]) => [
          id,
          { version, width, bytes: blob.size },
        ]),
      ),
    keepFar: (_page, screen, copy) => void kept.far.set(screen, copy),
    keepNear: (_page, screen, copy) => void kept.near.set(screen, copy),
    prune: (_page, versions) => void pruned.push(versions),
    trim: async () => {},
  };
  const asked: string[] = [];
  const network = { answer: async (url: string) => new Blob([url]) };
  const copies = new KeptCopies(
    store,
    ({ url }) => {
      asked.push(url);
      return network.answer(url);
    },
    1,
  );
  return { copies, kept, pruned, asked, network };
}

const picture = (size: ScreenPicture["size"], width: number): ScreenPicture => ({
  url: `${size}/home`,
  width,
  size,
  kept: { page: "page", screen: "home", version: "drawn-1" },
});
const ahead = (screen: string, version = "drawn-1"): AheadScreen => ({
  page: "page",
  screen,
  version,
  widest: { url: `large/${screen}`, width: 1280 },
  mid: { url: `small/${screen}`, width: 640 },
});
const copyOf = (from: string, width: number, more: Partial<NearCopy> = {}): NearCopy => ({
  version: "drawn-1",
  blob: new Blob([from]),
  width,
  ...more,
});
/** The far view's cut of a screen: from the one picture unless told otherwise. */
const cutOf = (screen: string, x: number, urls = ["sheet"]): FarPicture => ({
  url: `sheet#${screen}`,
  width: 96,
  height: 60,
  pieces: urls.map((url, at) => ({ url, x, y: 0, w: 48, h: 60, left: at * 48, top: 0 })),
  own: {
    ...picture("thumb", 192),
    url: `thumb/${screen}`,
    kept: { page: "page", screen, version: "drawn-1" },
  },
});
const read = async (copies: KeptCopies, one: ScreenPicture | FarPicture) =>
  ((await copies.read(one)) as Shown).from;

test("an image this machine keeps is asked of no one, whatever the size the view wants", async () => {
  const { copies, asked } = setUp({
    near: { home: copyOf("kept", 1280, { mid: { blob: new Blob(["kept mid"]), width: 640 } }) },
    far: { home: { version: "drawn-1", blob: new Blob(["kept far"]), width: 192 } },
  });
  expect(await read(copies, picture("large", 1280))).toBe("kept");
  expect(await read(copies, picture("small", 640))).toBe("kept mid");
  expect(await read(copies, picture("thumb", 192))).toBe("kept far");
  expect(asked).toEqual([]);
});

test("a copy of another drawing, too narrow or unreadable is read again from its address, then kept", async () => {
  const { copies, kept, asked } = setUp({
    near: { home: copyOf("old", 1280, { version: "drawn-0" }) },
    far: { home: { version: "drawn-1", blob: new Blob(["narrow"]), width: 40 } },
  });
  expect(await read(copies, picture("large", 1280))).toBe("large/home");
  expect(kept.near.get("home")).toMatchObject({ version: "drawn-1", width: 1280 });
  expect(await read(copies, picture("thumb", 192))).toBe("thumb/home");
  expect(kept.far.get("home")?.width).toBe(192);
  kept.near.set("home", copyOf("unreadable", 1280));
  expect(await read(copies, picture("large", 1280))).toBe("large/home");
  expect(asked).toEqual(["large/home", "thumb/home", "large/home"]);
});

test("screens seen from afar are cut from the pictures that hold them, each read once for all", async () => {
  const { copies, asked } = setUp();
  const seen = await Promise.all([
    read(copies, cutOf("home", 0)),
    read(copies, cutOf("cart", 100)),
    read(copies, cutOf("wide", 200, ["sheet", "next"])),
  ]);
  expect(seen).toEqual([
    "96×60: sheet 0,0 48×60 > 0,0",
    "96×60: sheet 100,0 48×60 > 0,0",
    "96×60: sheet 200,0 48×60 > 0,0 + next 200,0 48×60 > 48,0",
  ]);
  expect(asked).toEqual(["sheet", "next"]);
});

test("a cut gives way to the copy kept, and to the screen's own image where the far view is refused", async () => {
  const { copies, kept, asked, network } = setUp({
    far: { cart: { version: "drawn-1", blob: new Blob(["kept far"]), width: 192 } },
  });
  const { answer } = network;
  network.answer = async (url) => {
    if (url === "sheet") throw new Error("An image answered 404");
    return answer(url);
  };
  expect(await read(copies, cutOf("cart", 100))).toBe("kept far");
  expect(asked).toEqual([]);
  expect(await read(copies, cutOf("home", 0))).toBe("thumb/home");
  expect(await read(copies, cutOf("next", 200))).toBe("thumb/next");
  expect(asked).toEqual(["sheet", "thumb/home", "thumb/next"]);
  expect([...kept.far.keys()]).toEqual(["cart", "home", "next"]);
});

test("a browser that keeps nothing reads every image from its address, and none ahead", async () => {
  const asked: string[] = [];
  const copies = new KeptCopies(null, async ({ url }) => {
    asked.push(url);
    return new Blob([url]);
  });
  copies.ahead([ahead("one")]);
  expect(await read(copies, picture("large", 1280))).toBe("large/home");
  expect(await read(copies, cutOf("home", 0))).toBe("96×60: sheet 0,0 48×60 > 0,0");
  expect(asked).toEqual(["large/home", "sheet"]);
});

test("a page's screens are read ahead once each, but those kept, and what it shows no more is dropped", async () => {
  const { copies, kept, pruned, asked } = setUp({ near: { kept: copyOf("kept", 1280) } });
  const page = [ahead("kept"), ahead("one"), ahead("two")];
  copies.ahead(page);
  await waitFor(() => expect([...kept.near.keys()]).toEqual(["kept", "one", "two"]));
  expect(kept.near.get("one")).toMatchObject({ width: 1280, mid: { width: 640 } });
  expect(asked.sort()).toEqual(["large/one", "large/two", "small/one", "small/two"]);
  expect(pruned.map((versions) => [...versions.keys()])).toEqual([["kept", "one", "two"]]);
  copies.ahead(page);
  await new Promise((done) => setTimeout(done, 20));
  expect(asked.length).toBe(4);
});

test("a read ahead that failed is tried again, a few times at most", async () => {
  const { copies, kept, asked, network } = setUp();
  const { answer } = network;
  network.answer = async (url) => {
    if (url === "large/broken") throw new Error("Lost");
    if (url === "large/late" && asked.filter((one) => one === url).length === 1)
      throw new Error("Lost");
    return answer(url);
  };
  copies.ahead([ahead("late"), ahead("broken")]);
  await waitFor(() => expect(asked.filter((one) => one === "large/broken").length).toBe(4));
  await new Promise((done) => setTimeout(done, 20));
  expect(asked.filter((one) => one === "large/broken").length).toBe(4);
  expect([...kept.near.keys()]).toEqual(["late"]);
});

test("a file the browser does not read is not kept ahead: the next read of it may be sound", async () => {
  const { copies, kept, asked, network } = setUp();
  const { answer } = network;
  network.answer = async (url) =>
    url === "large/home" && asked.filter((one) => one === url).length === 1
      ? new Blob(["unreadable"])
      : answer(url);
  copies.ahead([ahead("home")]);
  await waitFor(() => expect(kept.near.size).toBe(1));
  expect(await kept.near.get("home")?.blob.text()).toBe("large/home");
});

test("a screen drawn again weighs what is kept of it, not what was", async () => {
  const { copies, kept, network } = setUp();
  // Three of them are more than a page may have.
  const big = new Blob(["drawn"]);
  Object.defineProperty(big, "size", { value: 150 * 1024 * 1024 });
  network.answer = async () => big;
  for (const version of ["drawn-1", "drawn-2", "drawn-3"]) {
    copies.ahead([{ ...ahead("again", version), mid: null }]);
    await waitFor(() => expect(kept.near.get("again")?.version).toBe(version));
  }
  copies.ahead([ahead("other")]);
  await waitFor(() => expect(kept.near.has("other")).toBe(true));
});

test("what is read ahead waits for what the view asks, and stops as it moves", async () => {
  const { copies, asked, network } = setUp();
  const { answer } = network;
  let release = () => {};
  network.answer = (url) =>
    url === "large/home"
      ? new Promise((done) => {
          release = () => void answer(url).then(done);
        })
      : answer(url);
  const viewed = copies.read(picture("large", 1280));
  await waitFor(() => expect(asked).toEqual(["large/home"]));
  copies.ahead([ahead("one")]);
  await new Promise((done) => setTimeout(done, 20));
  expect(asked).toEqual(["large/home"]);
  copies.ahead([]);
  release();
  await viewed;
  await new Promise((done) => setTimeout(done, 250));
  expect(asked).toEqual(["large/home"]);
});

test("a copy kept before there were sharp images serves the widths it holds, and stays beside the sharp one", async () => {
  const { copies, kept, asked } = setUp({
    near: { home: copyOf("kept", 1280, { mid: { blob: new Blob(["kept mid"]), width: 640 } }) },
  });
  expect(await read(copies, picture("large", 1280))).toBe("kept");
  expect(asked).toEqual([]);
  expect(await read(copies, picture("sharp", 2880))).toBe("sharp/home");
  expect(kept.near.get("home")).toMatchObject({ width: 2880, mid: { width: 1280 } });
  expect(await read(copies, picture("large", 1280))).toBe("kept");
  expect(await read(copies, picture("sharp", 2880))).toBe("sharp/home");
  expect(asked).toEqual(["sharp/home"]);
});

const wide = (screen: string): AheadScreen => ({
  ...ahead(screen),
  sharp: { url: `sharp/${screen}`, width: 2880 },
});

test("a wide screen's sharp image is read ahead over the large one kept, which is not read again", async () => {
  const { copies, kept, asked } = setUp({ near: { kept: copyOf("kept", 1280) } });
  copies.ahead([wide("kept"), wide("new")]);
  await waitFor(() => expect(kept.near.get("new")?.width).toBe(2880));
  await waitFor(() => expect(kept.near.get("kept")?.width).toBe(2880));
  expect(await kept.near.get("kept")?.mid?.blob.text()).toBe("kept");
  expect(kept.near.get("new")?.mid?.width).toBe(1280);
  expect(asked.sort()).toEqual(["large/new", "sharp/kept", "sharp/new"]);
});

test("once the sharp images have their share of the store, the next screens keep their large one", async () => {
  const big = new Blob(["kept"]);
  Object.defineProperty(big, "size", { value: 210 * 1024 * 1024 });
  const { copies, kept, asked } = setUp({
    near: { near: { version: "drawn-1", blob: big, width: 2880 } },
  });
  copies.ahead([wide("near"), wide("next")]);
  await waitFor(() => expect(kept.near.get("next")?.width).toBe(1280));
  await new Promise((done) => setTimeout(done, 20));
  expect(asked.sort()).toEqual(["large/next", "small/next"]);
});

test("a zoom in names the sharp image of the screen it closes on, once it nears needing it", () => {
  const pictures = new SignedPictures({ load: async () => null });
  const home = screenAt("home", 0, { w: 1440, h: 900, sharpUrl: "sharp/home" });
  const phone = screenAt("phone", 2000, { w: 390, h: 844 });
  pictures.page = {
    pageId: "page",
    revision: 1,
    nodes: new Map(),
    screens: new Map([home, phone].map((one) => [one.id, one])),
  };
  expect(pictures.aheadOf({ x: 0, y: 0 })[0]).toMatchObject({
    sharp: { url: "sharp/home", width: 2880 },
    widest: { url: "large/home", width: 1280 },
    mid: { url: "small/home" },
  });
  /** A zoom about a point of the board that stands at 400, 300 in the view. */
  const about = (x: number, y: number) => (zoom: number) => ({
    x: x - 400 / zoom,
    y: y - 300 / zoom,
    zoom,
  });
  const onHome = about(700, 400);
  expect(pictures.closingOn(onHome(0.3), onHome(0.4), 2)?.url).toBe("sharp/home");
  expect(pictures.closingOn(onHome(0.05), onHome(0.1), 2)).toBeNull();
  expect(pictures.closingOn(onHome(0.4), onHome(0.3), 2)).toBeNull();
  const onPhone = about(2100, 400);
  expect(pictures.closingOn(onPhone(0.3), onPhone(0.4), 2)).toBeNull();
  const beside = about(1700, 400);
  expect(pictures.closingOn(beside(0.3), beside(0.4), 2)).toBeNull();
});

test("the nearest to the view is read first, and a screen whose drawing has no lasting name is not kept", () => {
  const pictures = new SignedPictures({ load: async () => null });
  const screens = [
    screenAt("far", 9000),
    screenAt("near", 0),
    screenAt("version", 100, { drawing: null }),
  ];
  pictures.page = {
    pageId: "page",
    revision: 1,
    nodes: new Map(),
    screens: new Map(screens.map((one) => [one.id, one])),
  };
  const list = pictures.aheadOf({ x: 640, y: 400 });
  expect(list.map(({ screen }) => screen)).toEqual(["near", "far"]);
  expect(list[0]).toMatchObject({
    page: "page",
    version: "drawn-1",
    widest: { url: "large/near", width: 1280 },
    mid: { url: "small/near", width: 640 },
  });
});

test("a screen is asked for as its page's far view shows it, its own image beside it, up to where it is seen wider", async () => {
  const asked: Still["pictures"][] = [];
  const pictures = new SignedPictures({
    load: async ({ still }) => {
      asked.push(still.pictures);
      return null;
    },
  });
  const far = { url: "sheet", x: 0, y: 0, w: 96, h: 60, box: { x: 0, y: 0, w: 1280, h: 800 } };
  const home = screenAt("home", 0, { far });
  pictures.page = {
    pageId: "page",
    revision: 1,
    nodes: new Map(),
    screens: new Map([["home", home]]),
  };
  const still = { id: "home", x: 0, y: 0, w: 1280, h: 800, version: "1", pictures: [] };
  const part = { x: 0, y: 0, w: 1, h: 1 };
  for (const imageWidth of [80, 160, 1280])
    await pictures.load({ still, part, width: 1, height: 1, imageWidth });
  expect(asked).toMatchObject([
    [{ url: "sheet#home", own: { url: "thumb/home", kept: { screen: "home" } } }],
    [{ url: "thumb/home" }],
    [{ url: "large/home" }],
  ]);
});
