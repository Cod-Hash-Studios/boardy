import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { waitFor } from "@testing-library/react";
import { ScreenLoops } from "../../../../src/modules/boards/canvas/screen-loops";
import type { ScreenPlace } from "../../../../src/modules/boards/engine/page-store";

const SIZE = { width: 1440, height: 900, dpr: 1 };
/** A phone's screen is 160 px wide: too small for its live page, large enough for its loop. */
const FAR = { x: 0, y: 0, zoom: 160 / 390 };
const NEAR = { x: 0, y: 0, zoom: 1 };

const screenAt = (index: number, more: Partial<ScreenPlace> = {}): ScreenPlace => ({
  id: `s${index}`,
  parentId: null,
  name: `Screen ${index}`,
  x: index * 400,
  y: 0,
  w: 390,
  h: 1600,
  url: "about:blank",
  previewUrl: `https://store.test/${index}.webp`,
  version: "1",
  previewVersion: "drawn",
  byAgent: false,
  clip: { url: `https://screens.test/clips/${index}.webm?v=1`, h: 844, scale: 1 },
  ...more,
});
const pageOf = (...screens: ScreenPlace[]) => new Map(screens.map((one) => [one.id, one]));

const isPlaying = new WeakSet<HTMLMediaElement>();
let loops: ScreenLoops | null = null;
let opened: string[] = [];

function open(screens: ReturnType<typeof pageOf>, camera = FAR, size = SIZE) {
  const host = document.createElement("div");
  document.body.append(host);
  const made = new ScreenLoops(host, () => (opened = [...made.open]));
  loops = made;
  made.update(screens);
  made.follow(camera, size);
  const boxOf = (id: string) => host.querySelector<HTMLElement>(`[data-loop="${id}"]`);
  const videoOf = (id: string) => boxOf(id)?.querySelector("video") ?? null;
  const laid = () =>
    [...host.querySelectorAll<HTMLElement>("[data-loop]")].map(({ dataset }) => dataset.loop ?? "");
  const isLaid = (...ids: string[]) =>
    waitFor(() => expect(laid().toSorted()).toEqual(ids.toSorted()));
  /** Its picture and its first frame are there. */
  const answer = (id: string) => {
    boxOf(id)?.querySelector("img")?.dispatchEvent(new Event("load"));
    videoOf(id)?.dispatchEvent(new Event("playing"));
  };
  const playing = () =>
    laid().filter((id) => {
      const video = videoOf(id);
      return video && isPlaying.has(video);
    });
  return { loops: made, host, boxOf, videoOf, laid, isLaid, answer, playing };
}

const calm = (matches: boolean) =>
  spyOn(window, "matchMedia").mockImplementation(
    () => Object.assign(new EventTarget(), { matches }) as unknown as MediaQueryList,
  );

const spies: { mockRestore: () => void }[] = [];
beforeEach(() => {
  opened = [];
  spies.push(
    spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (
      this: HTMLMediaElement,
    ) {
      isPlaying.add(this);
    }),
    spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      isPlaying.delete(this);
    }),
  );
});

afterEach(() => {
  loops?.close();
  loops = null;
  for (const spy of spies.splice(0)) spy.mockRestore();
  document.body.replaceChildren();
});

describe("the loops of the screens that move", () => {
  test("a screen that moves plays its loop, shown once its first frame is there", async () => {
    const { isLaid, videoOf, answer, boxOf } = open(
      pageOf(screenAt(0), screenAt(1, { clip: null })),
    );
    await isLaid("s0");
    const video = videoOf("s0");
    expect([video?.muted, video?.loop, video?.getAttribute("src")]).toEqual([
      true,
      true,
      "https://screens.test/clips/0.webm?v=1",
    ]);
    // Until then the canvas goes on drawing its picture.
    expect(opened).toEqual([]);
    expect(video?.style.opacity).toBe("0");
    answer("s0");
    expect(opened).toEqual(["s0"]);
    expect(video?.style.opacity).toBe("1");
    // Under it, its whole picture: the loop shows the first viewport alone.
    expect(boxOf("s0")?.querySelector("img")?.getAttribute("src")).toBe(
      "https://store.test/0.webp",
    );
    expect([boxOf("s0")?.style.width, boxOf("s0")?.style.height]).toEqual(["390px", "1600px"]);
  });

  test("it is laid at the scale it was recorded at, whatever row its colours left out", async () => {
    const clip = { url: "https://screens.test/clips/0.webm?v=1", h: 900, scale: 1280 / 1500 };
    const { isLaid, videoOf } = open(pageOf(screenAt(0, { w: 1500, h: 900, clip })), {
      ...FAR,
      zoom: 0.12,
    });
    await isLaid("s0");
    const video = videoOf("s0") as HTMLVideoElement;
    Object.defineProperties(video, { videoWidth: { value: 1280 }, videoHeight: { value: 768 } });
    video.dispatchEvent(new Event("loadedmetadata"));
    expect([video.style.width, video.style.height]).toEqual(["1500px", "900px"]);
  });

  test("a few play at once, the nearest the centre of the view", async () => {
    const screens = Array.from({ length: 9 }, (_, index) => screenAt(index));
    const { isLaid, playing } = open(pageOf(...screens));
    // 1440 px at 160 px a screen: the view's centre stands on the fifth.
    await isLaid("s2", "s3", "s4", "s5");
    expect(playing().length).toBe(4);
  });

  test("none plays while the view moves or a hand holds something: each stops where it is", async () => {
    const { loops, isLaid, playing, answer, laid } = open(pageOf(screenAt(0)));
    await isLaid("s0");
    answer("s0");
    loops.follow({ ...FAR, x: 10 }, SIZE);
    expect(playing()).toEqual([]);
    expect([laid(), opened]).toEqual([["s0"], ["s0"]]);
    await waitFor(() => expect(playing()).toEqual(["s0"]));
    loops.hold(true);
    expect(playing()).toEqual([]);
    loops.follow({ ...FAR, x: 20 }, SIZE);
    await Bun.sleep(300);
    expect(playing()).toEqual([]);
    loops.hold(false);
    await waitFor(() => expect(playing()).toEqual(["s0"]));
  });

  test("its live page takes its place, and close up it is the page's to move", async () => {
    const { loops, isLaid, answer, laid } = open(pageOf(screenAt(0)));
    await isLaid("s0");
    answer("s0");
    loops.setPages(new Set(["s0"]));
    expect([laid(), [...loops.open]]).toEqual([[], []]);
    loops.setPages(new Set());
    loops.follow(NEAR, SIZE);
    await Bun.sleep(300);
    expect(laid()).toEqual([]);
  });

  test("a page sized by its viewport, never live on the board, plays close up while it reads sharp", async () => {
    const still = screenAt(0, { h: 844, stillUrl: "https://store.test/0-large.webp" });
    const { loops, laid } = open(pageOf(still), NEAR);
    await waitFor(() => expect(laid()).toEqual(["s0"]));
    loops.follow({ x: 0, y: 0, zoom: 4 }, SIZE);
    await waitFor(() => expect(laid()).toEqual([]));
  });

  test("too small to be read, under another screen, or for who asks less motion, a screen stays its picture", async () => {
    const small = open(pageOf(screenAt(0)), { x: 0, y: 0, zoom: 0.2 });
    await Bun.sleep(300);
    expect(small.laid()).toEqual([]);
    small.loops.close();
    const under = open(pageOf(screenAt(0), screenAt(1, { x: 100, clip: null })));
    await Bun.sleep(300);
    expect(under.laid()).toEqual([]);
    under.loops.close();
    spies.push(calm(true));
    const still = open(pageOf(screenAt(0)));
    await Bun.sleep(300);
    expect(still.laid()).toEqual([]);
  });

  test("none plays once the person stopped them, and they come back once allowed", async () => {
    const { loops, laid, isLaid, answer } = open(pageOf(screenAt(0)));
    await isLaid("s0");
    answer("s0");
    loops.allow(false);
    await waitFor(() => expect(opened).toEqual([]));
    loops.follow({ ...FAR, x: 10 }, SIZE);
    await Bun.sleep(300);
    expect(laid()).toEqual([]);
    loops.allow(true);
    await isLaid("s0");
  });

  test("its address signed again leaves it playing; drawn anew, it gives way to its new picture", async () => {
    const { loops, isLaid, videoOf, answer } = open(pageOf(screenAt(0)));
    await isLaid("s0");
    answer("s0");
    const video = videoOf("s0");
    const again = { url: "https://screens.test/again/0.webm?v=1", h: 844, scale: 1 };
    loops.update(pageOf(screenAt(0, { clip: again })));
    await Bun.sleep(300);
    expect(videoOf("s0") === video).toBe(true);
    loops.update(pageOf(screenAt(0, { previewVersion: "drawn again", clip: null })));
    await waitFor(() => expect(opened).toEqual([]));
    // Its box stays until the canvas has drawn its picture back in its place.
    expect(videoOf("s0") === video).toBe(true);
    loops.follow(FAR, SIZE);
    await isLaid();
  });

  test("one that cannot be played leaves the picture, and is not asked for again", async () => {
    const { loops, isLaid, videoOf } = open(pageOf(screenAt(0)));
    await isLaid("s0");
    videoOf("s0")?.dispatchEvent(new Event("error"));
    expect(opened).toEqual([]);
    loops.follow({ ...FAR, x: 5 }, SIZE);
    await Bun.sleep(300);
    await isLaid();
  });
});
