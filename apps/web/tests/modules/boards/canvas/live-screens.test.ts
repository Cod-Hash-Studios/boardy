import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { until } from "@app/testing/wait";
import { waitFor } from "@testing-library/react";
import {
  LiveScreens,
  type LiveScreensOptions,
} from "../../../../src/modules/boards/canvas/live-screens";
import type { ScreenPlace } from "../../../../src/modules/boards/engine/page-store";
import { MARK_ROOM } from "../../../../src/modules/boards/engine/warning-mark";
import { portsRead, readyPage } from "../../../helpers/page-port";

const SIZE = { width: 1440, height: 900, dpr: 1 };
const NEAR = { x: 0, y: 0, zoom: 1 };

const screenAt = (index: number, more: Partial<ScreenPlace> = {}): ScreenPlace => ({
  id: `s${index}`,
  parentId: null,
  name: `Screen ${index}`,
  x: index * 400,
  y: 0,
  w: 390,
  h: 844,
  url: "about:blank",
  previewUrl: null,
  version: "1",
  previewVersion: null,
  byAgent: false,
  ...more,
});
const pageOf = (...screens: ScreenPlace[]) => new Map(screens.map((one) => [one.id, one]));

let live: LiveScreens | null = null;
function open(screens: ReturnType<typeof pageOf>, options: LiveScreensOptions = {}) {
  const host = document.createElement("div");
  const canvas = document.createElement("canvas");
  host.append(canvas);
  document.body.append(host);
  const opened: string[][] = [];
  let named = 0;
  const made = new LiveScreens(host, options, {
    onOpen: (ids) => opened.push([...ids]),
    onMark: () => named++,
  });
  live = made;
  made.update(screens);
  made.follow(NEAR, SIZE);
  const frames = () => [...host.querySelectorAll("iframe")];
  const laid = (count: number) => waitFor(() => expect(frames().length).toBe(count));
  /** Every page laid last loads, says it is there and, once asked, that it has painted. */
  const answer = async (hasPainted = true) => {
    for (const frame of frames().filter((one) => one.title !== "")) {
      const port = readyPage(frame);
      port.onmessage = ({ data }) => {
        if (hasPainted && data.type === "paint")
          port.postMessage({ v: 1, type: "painted", n: data.n });
      };
    }
    await portsRead();
    await portsRead();
  };
  const isOpen = (...ids: string[]) =>
    waitFor(() => expect((opened.at(-1) ?? []).join()).toBe(ids.join()));
  return { live: made, host, canvas, opened, frames, laid, answer, isOpen, named: () => named };
}

afterEach(() => {
  live?.close();
  live = null;
  document.body.replaceChildren();
});

describe("the live pages under the canvas", () => {
  test("a page is sandboxed, under the canvas, which opens over it once it has painted", async () => {
    const { host, canvas, opened, frames, laid, answer } = open(pageOf(screenAt(0)));
    await laid(1);
    const [frame] = frames();
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame?.style.clipPath).toBe("");
    const root = host.querySelector<HTMLElement>("[data-board-layer='live']");
    expect(root?.nextElementSibling === canvas).toBe(true);
    expect(root?.style.zIndex).toBe("");
    // Loaded alone, it may be a refusal; there, it may have nothing to show yet.
    frame?.dispatchEvent(new Event("load"));
    expect(opened).toEqual([]);
    await answer(false);
    expect(opened).toEqual([]);
    await answer();
    expect(opened).toEqual([["s0"]]);
    // Said again and again, nothing new: what else moves on the board would stop at each.
    await answer();
    expect(opened).toEqual([["s0"]]);
  });

  test("a screen shown by its still, too small or out of the view, keeps its image", async () => {
    const { frames, laid, answer, isOpen, opened } = open(
      pageOf(screenAt(0), screenAt(1, { stillUrl: "/still" }), screenAt(2, { x: 9000 })),
    );
    await laid(1);
    expect(frames()[0]?.title).toBe("Screen 0");
    await answer();
    await isOpen("s0");
    live?.follow({ x: 0, y: 0, zoom: 0.2 }, SIZE);
    await isOpen();
    expect(opened.every((ids) => ids.every((id) => id === "s0"))).toBe(true);
  });

  test("a page out of the view closes its hole and is kept for the way back", async () => {
    const { live, frames, laid, answer, isOpen } = open(pageOf(screenAt(0)));
    await laid(1);
    await answer();
    await isOpen("s0");
    const [frame] = frames();
    live.follow({ ...NEAR, x: 5000 }, SIZE);
    await isOpen();
    live.follow(NEAR, SIZE);
    await isOpen("s0");
    expect(frames().length).toBe(1);
    expect(frames()[0] === frame).toBe(true);
  });

  test("a page asked for while a hand holds something is laid once it lets go", async () => {
    const { live, laid, frames } = open(pageOf(screenAt(0)));
    await laid(1);
    live.hold(true);
    live.update(pageOf(screenAt(0), screenAt(1)));
    live.follow(NEAR, SIZE);
    live.layer.scan();
    for (let frame = 0; frame < 5; frame++)
      await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(frames().length).toBe(1);
    live.hold(false);
    await laid(2);
  });

  test("a screen moved or resized takes its page along in the frame the canvas is drawn in", async () => {
    const { live, host, laid } = open(pageOf(screenAt(0)));
    await laid(1);
    live.update(pageOf(screenAt(0, { x: 40, y: 12, w: 500 })));
    live.follow({ x: 10, y: 0, zoom: 2 }, SIZE);
    const box = host.querySelector<HTMLElement>("[data-screen='s0']");
    expect([box?.style.left, box?.style.top, box?.style.width]).toEqual(["40px", "12px", "500px"]);
    expect(box?.parentElement?.style.transform).toBe("translate(-20px,0px) scale(2)");
  });

  test("a screen written again stays open over the page it had until the next one has painted", async () => {
    const { live, host, frames, laid, answer, isOpen, opened } = open(pageOf(screenAt(0)));
    await laid(1);
    await answer();
    await isOpen("s0");
    // Signed again alone, its page is left as it is.
    live.update(pageOf(screenAt(0, { url: "about:blank?signed" })));
    expect(frames()[0]?.getAttribute("src")).toBe("about:blank");
    live.update(pageOf(screenAt(0, { version: "2" })));
    // It answers nothing: laid again under itself.
    await laid(2);
    expect(host.querySelectorAll("iframe[title='']").length).toBe(1);
    await answer(false);
    expect(frames().length).toBe(2);
    await answer();
    expect(frames().length).toBe(1);
    expect(opened.length).toBe(1);
    live.update(pageOf());
    live.follow(NEAR, SIZE);
    await isOpen();
    expect(frames().length).toBe(0);
  });

  test("a canvas closed is told nothing more, a page still waiting for its next one to paint", async () => {
    const { live, frames, laid, answer, opened } = open(pageOf(screenAt(0)));
    await laid(1);
    await answer();
    const timers = spyOn(globalThis, "setTimeout");
    live.update(pageOf(screenAt(0, { version: "2" })));
    await until("its next page is laid", () => frames().length === 2);
    const late = timers.mock.calls.filter(([, ms]) => ms === 20_000);
    live.close();
    expect(late.length).toBeGreaterThan(0);
    for (const [run] of late) run();
    expect(opened).toEqual([["s0"]]);
  });

  test("BRD-66: a name stops short of the mark of what is wrong in its screen, where that mark is laid", () => {
    const wrong = screenAt(0, { drawnWarnings: ["too_wide"] });
    const ends = (options?: LiveScreensOptions) => {
      const { live } = open(pageOf(wrong), options);
      return [wrong, screenAt(1)].map((one) => live.titleOf(one).nameEnd);
    };
    expect(ends()).toEqual([0, 0]);
    live?.close();
    expect(ends({ markWarnings: () => () => {} })).toEqual([MARK_ROOM, 0]);
  });

  test("a screen an agent wrote wears the mark after its name, drawn by the canvas, and a ring over it", async () => {
    const { live, host, laid, named } = open(pageOf(screenAt(0)), { agentMark: "by the agent" });
    await laid(1);
    live.update(pageOf(screenAt(0, { version: "2", byAgent: true })));
    expect(named()).toBe(1);
    expect([0, 1].map((nth) => live.titleOf(screenAt(nth)).name)).toEqual([
      "Screen 0 · by the agent",
      "Screen 1",
    ]);
    const marks = host.querySelector("[data-board-layer='marks']");
    const rings = [...(marks?.querySelectorAll<HTMLElement>("div") ?? [])].filter((one) =>
      one.style.boxShadow.includes("--info"),
    );
    expect(rings.length).toBe(1);
  });
});
