import { afterEach, describe, expect, it } from "bun:test";
import {
  CHANNEL_LIMITS,
  type ScreenCommand,
  type ScreenMessage,
} from "@app/types/modules/screens/channel";
import { waitFor } from "@testing-library/react";
import { applyChanges } from "@/modules/boards/engine/apply";
import { LiveLayer, type LiveLayerOptions } from "@/modules/boards/engine/live-layer";
import { LIVE_TUNING } from "@/modules/boards/engine/live-tuning";
import {
  emptySnapshot,
  type PageSnapshot,
  type ScreenPlace,
} from "@/modules/boards/engine/page-store";
import { AGENT_MARK_MS } from "@/modules/boards/engine/screen-marks";
import type { LiveView } from "@/modules/boards/engine/view-motion";
import { mountWarningMark } from "@/modules/boards/engine/warning-mark";
import { pageWindow, portsRead } from "../../../helpers/page-port";

/** The live pages of the screens (BRD-05, BRD-07), under the board's canvas. */

const screen = (id: string, over: Partial<ScreenPlace> = {}): ScreenPlace => ({
  id,
  parentId: null,
  name: `Écran ${id}`,
  x: 0,
  y: 0,
  w: 390,
  h: 844,
  url: `https://screens.test/${id}.html?sig=1`,
  previewUrl: null,
  version: "2026-12-07T10:00:00.000Z",
  previewVersion: null,
  byAgent: false,
  ...over,
});

const snapshotOf = (...screens: ScreenPlace[]): PageSnapshot => ({
  ...emptySnapshot("page"),
  screens: new Map(screens.map((s) => [s.id, s])),
});

const VIEW: LiveView = { x: 0, y: 0, zoom: 1, width: 1600, height: 1000 };

describe("the live layer", () => {
  let layer: LiveLayer | null = null;
  afterEach(() => layer?.dispose());

  /** The screens an agent just wrote, as the canvas was last told of them. */
  let marked: readonly string[] = [];
  const canvas: LiveLayerOptions["canvas"] = {
    open: () => {},
    mark: (ids) => {
      marked = ids;
    },
  };

  async function shown(screens: ScreenPlace[], over: Partial<LiveLayerOptions> = {}) {
    const byId = new Map(screens.map((s) => [s.id, s]));
    layer = new LiveLayer({
      urlOf: (id) => byId.get(id)?.url ?? null,
      nameOf: (id) => byId.get(id)?.name ?? "",
      page: () => ({ screens, view: VIEW }),
      canvas,
      marksAgent: true,
      ...over,
    });
    document.body.append(layer.root, layer.marks);
    layer.scan();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    return { layer, byId };
  }

  it("shows each screen close up from its own origin, sandboxed to scripts alone", async () => {
    const { layer } = await shown([screen("a")]);
    const frame = layer.root.querySelector("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame?.getAttribute("src")).toBe("https://screens.test/a.html?sig=1");
    expect(frame?.title).toBe("Écran a");
  });

  it("reloads a rewritten screen and marks an agent's write for a moment (BRD-07)", async () => {
    const { layer, byId } = await shown([screen("a")]);
    byId.set("a", screen("a", { url: "https://screens.test/a.html?sig=2", byAgent: true }));
    layer.refresh("a", true);
    expect(layer.root.querySelector("iframe")?.getAttribute("src")).toContain("sig=2");
    const box = layer.root.querySelector<HTMLElement>("[data-screen='a']");
    expect(box?.dataset.written).toBe("agent");
    expect(marked).toEqual(["a"]);
    expect(AGENT_MARK_MS).toBeLessThanOrEqual(5000);
  });

  it("marks beside its name a screen its drawing could not show whole, and drops the mark once whole", async () => {
    const byId = new Map([["a", screen("a", { drawnWarnings: ["viewport_bound"] })]]);
    const mounted: string[] = [];
    let unmounted = 0;
    const { layer } = await shown([...byId.values()], {
      warnings: {
        of: (id) => byId.get(id)?.drawnWarnings ?? [],
        mount: (host, warnings) => {
          mounted.push(`${host.dataset.screenWarning}:${warnings.join(",")}`);
          return () => {
            unmounted++;
          };
        },
      },
    });
    // In the marks' layer, which sits above the board's canvas.
    const host = layer.marks.querySelector<HTMLElement>("[data-screen='a'] [data-screen-warning]");
    expect(host).not.toBeNull();
    // Beside the name, above the frame, and reachable by the pointer in a layer that is not.
    expect(host?.style.pointerEvents).toBe("auto");
    expect(mounted).toEqual(["a:viewport_bound"]);
    // Marked again while its page has the pointer: the mark's box takes none of it.
    const box = layer.root.querySelector<HTMLElement>("[data-screen='a']");
    if (box) box.style.pointerEvents = "auto";
    layer.rewarn("a");
    const at = layer.marks.querySelector<HTMLElement>("[data-screen='a']");
    expect(at?.style.pointerEvents).toBe("");
    byId.set("a", screen("a", { drawnWarnings: [] }));
    layer.refresh("a", false);
    expect(layer.marks.querySelector("[data-screen-warning]")).toBeNull();
    expect(unmounted).toBe(2);
  });

  it("lays the board's mark reachable by the keyboard: focus shows its sentence, Escape and blur hide it", () => {
    const host = document.createElement("span");
    document.body.append(host);
    const unmount = mountWarningMark(host, "Bloc à la hauteur de l'écran.");
    const mark = host.querySelector<HTMLElement>("[role=img]");
    expect(mark?.getAttribute("aria-label")).toBe("Bloc à la hauteur de l'écran.");
    expect(mark?.tabIndex).toBe(0);
    const tip = () => document.querySelector("[data-slot=tooltip-content]")?.textContent ?? null;
    mark?.focus();
    expect(tip()).toBe("Bloc à la hauteur de l'écran.");
    mark?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(tip()).toBeNull();
    mark?.dispatchEvent(new FocusEvent("focus"));
    expect(tip()).not.toBeNull();
    mark?.blur();
    mark?.dispatchEvent(new FocusEvent("blur"));
    expect(tip()).toBeNull();
    unmount();
    expect(host.childElementCount).toBe(0);
  });

  it("lays no live page for a screen shown by its still, whatever the zoom, and those of the others", async () => {
    // Sized by its viewport, its shape would change as one zooms in: the canvas draws it.
    const { layer } = await shown([screen("a"), screen("b", { x: 500 })], {
      stillOf: (id) => (id === "a" ? "https://screens.test/images/a/large.png?v=1" : null),
    });
    expect(layer.root.querySelector("[data-screen='a'] iframe")).toBeNull();
    expect(layer.root.querySelector("[data-screen='b'] iframe")).not.toBeNull();
  });

  /** A layer over a view the test moves: a zoom, a place, then what the layer lays there. */
  function moving(
    screens: ScreenPlace[],
    over: Pick<LiveLayerOptions, "tuning" | "stillOf"> & { use?: boolean; editable?: boolean } = {},
  ) {
    const { use, editable, ...options } = over;
    const byId = new Map(screens.map((s) => [s.id, s]));
    let view = VIEW;
    const made = new LiveLayer({
      urlOf: (id) => byId.get(id)?.url ?? null,
      nameOf: (id) => byId.get(id)?.name ?? "",
      page: () => ({ screens, view }),
      canvas,
      ...options,
      ...(use ? { useLabels: { stop: "Arrêter", back: "Retour", escape: "Échap", editable } } : {}),
    });
    layer = made;
    document.body.append(made.root);
    const at = async (zoom: number, x = 0) => {
      view = { ...view, zoom, x };
      made.scan();
      await new Promise((resolve) => requestAnimationFrame(resolve));
    };
    const frames = () =>
      [...made.root.querySelectorAll<HTMLElement>("iframe")].map(
        (frame) => frame.parentElement?.dataset.screen,
      );
    /** A step of a zoom gesture, as the board draws it: no rest, no frame waited for. */
    const looking = (from: Partial<LiveView>) => {
      view = { ...view, ...from };
      made.sync(view, screens, false);
    };
    const zooming = (zoom: number) => looking({ zoom });
    const panning = (x: number) => looking({ x });
    const loaded = () => {
      for (const frame of made.root.querySelectorAll("iframe"))
        frame.dispatchEvent(new Event("load"));
    };
    return { layer: made, at, frames, looking, zooming, panning, loaded };
  }

  const frameOf = (layer: LiveLayer, id: string) =>
    layer.root.querySelector<HTMLIFrameElement>(`[data-screen='${id}'] iframe`);

  it("lays at rest, hidden, the pages of screens too small to be live, the nearest to the pointer first", async () => {
    // Five phones side by side, 117 px wide at 30 %: none live. The view's middle stands by e.
    const { layer, at, frames } = moving(
      ["a", "b", "c", "d", "e"].map((id, index) => screen(id, { x: index * 450 })),
    );
    // The pointer on a: a, then b beside it, before e by the view's middle.
    layer.point({ x: 195 * 0.3, y: 422 * 0.3 });
    await at(0.3);
    expect(frames().sort()).toEqual(["a", "b"]);
    for (const id of ["a", "b"]) expect(frameOf(layer, id)?.style.visibility).toBe("hidden");
  });

  it("lays no page for what a pointer that holds something passes over", async () => {
    const { layer, at, frames } = moving(
      ["a", "b", "c", "d", "e", "f"].map((id, index) => screen(id, { x: index * 450 })),
    );
    await at(0.3);
    const were = frames().sort();
    const over = { x: 195 * 0.3, y: 422 * 0.3 };
    await new Promise((resolve) => setTimeout(resolve, 260));
    layer.point(over, true);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(frames().sort()).toEqual(were);
    // Let go, it is looked at as before.
    layer.point(over);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(frames()).toContain("a");
    expect(were).not.toContain("a");
  });

  it("lays first the page of the screen under the pointer, too small to be live, before the live ones", async () => {
    // At 30 %, a phone is 117 px wide, the wide screens around it 432 px: live, read first.
    const { layer, at, frames } = moving([
      screen("phone"),
      ...[500, 2000, 3500].map((x, index) => screen(`wide${index}`, { x, w: 1440, h: 900 })),
    ]);
    layer.point({ x: 195 * 0.3, y: 422 * 0.3 });
    await at(0.3);
    expect(frames()).toContain("phone");
    expect(frameOf(layer, "phone")?.style.visibility).toBe("hidden");
  });

  it("hands the pointer to a page laid ahead, hidden, only once shown, and shows it to who may change it alone", async () => {
    for (const editable of [false, true]) {
      const { layer, at, loaded } = moving([screen("a")], { use: true, editable });
      layer.point({ x: 195 * 0.3, y: 422 * 0.3 });
      await at(0.3);
      loaded();
      layer.ready("a");
      const box = layer.root.querySelector<HTMLElement>("[data-screen='a']");
      // Handed the pointer as it turned visible, a press fell through to no one.
      layer.glance("a");
      expect(box?.style.pointerEvents).toBe("");
      expect(frameOf(layer, "a")?.style.visibility).toBe(editable ? "" : "hidden");
      // Laid as the pointer came, its page is shown to who may change it, and taken at the next move.
      await at(0.3);
      layer.glance("a");
      expect(box?.style.pointerEvents).toBe(editable ? "auto" : "");
      if (!editable) layer.dispose();
    }
  });

  /** A screen's page that said it is ready: its port, and what the board heard of it. */
  const speaking = async (layer: LiveLayer, id: string) => {
    const frame = frameOf(layer, id) as HTMLIFrameElement;
    const { own, given } = pageWindow(frame);
    const ready = () =>
      layer.said(
        new MessageEvent("message", { data: { type: "boardy:ready" }, source: own as never }),
      );
    ready();
    const told: ScreenCommand[] = [];
    const port = given[0] as MessagePort;
    port.onmessage = (event) => told.push(event.data);
    /** What the board last asked of it, and the page saying that it has painted since. */
    const askedToPaint = async () => {
      await portsRead();
      return told.findLast((one) => one.type === "paint")?.n;
    };
    const painted = async (n?: number) => {
      port.postMessage({ v: 1, type: "painted", n: n ?? (await askedToPaint()) });
      await portsRead();
    };
    return { port, told, ready, given, askedToPaint, painted };
  };
  /** What a browser finds at a point of the window, which happy-dom, laying nothing out, cannot say. */
  const hits = (find: () => Element | null) => {
    Object.defineProperty(document, "elementFromPoint", { value: find, configurable: true });
  };
  afterEach(() => {
    Reflect.deleteProperty(document, "elementFromPoint");
  });

  it("believes a page in edit alone: the one handed the pointer to edit, or selected in with the keyboard", async () => {
    const { layer, at, loaded } = moving([screen("a"), screen("b", { x: 450 })], {
      use: true,
      editable: true,
    });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    await speaking(layer, "b");
    const press = { type: "press", x: 0, y: 0 };
    acting(true);
    hits(() => frameOf(layer, "a"));
    expect([layer.inEdit("a"), layer.handedAt("a", press)]).toEqual([false, null]);
    // The hand plays the page: a gesture of it is heard, an edit is not.
    layer.glance("a", false);
    expect(layer.inEdit("a")).toBe(false);
    expect(layer.handedAt("a", press)).not.toBeNull();
    layer.glance(null);
    layer.glance("a", true);
    expect([layer.inEdit("a"), layer.inEdit("b")]).toEqual([true, false]);
    expect(layer.handedAt("b", press)).toBeNull();
    // The pointer gone, the page selected in answers while it has the keyboard.
    layer.picked("a");
    layer.glance(null);
    expect(layer.inEdit("a")).toBe(false);
    frameOf(layer, "a")?.focus();
    expect(layer.inEdit("a")).toBe(true);
    a.port.close();
  });

  /** What the browser says of the person's own presses, in the board or in a page: forged by no page. */
  const acting = (isActive: boolean) => {
    Object.defineProperty(navigator, "userActivation", { value: { isActive }, configurable: true });
  };
  afterEach(() => {
    Reflect.deleteProperty(navigator, "userActivation");
  });

  it("keeps a page out of the keyboard's and a screen reader's reach, but while a hand is in it", async () => {
    const { layer, at, loaded } = moving([screen("a"), screen("b", { x: 450 })], {
      use: true,
      editable: true,
    });
    await at(1);
    loaded();
    await speaking(layer, "a");
    await speaking(layer, "b");
    const apart = () => ["a", "b"].filter((id) => frameOf(layer, id)?.hasAttribute("inert")).join();
    expect(apart()).toBe("a,b");
    layer.glance("a", true);
    expect(apart()).toBe("b");
    // Selected in, then typed in, the pointer gone: it keeps the keyboard.
    layer.picked("a");
    layer.glance("b", true);
    expect(apart()).toBe("");
    layer.glance(null);
    expect(apart()).toBe("b");
    layer.editingIn("a");
    layer.unpick();
    expect(apart()).toBe("b");
    layer.editingIn(null);
    expect(apart()).toBe("a,b");
    layer.use("b");
    expect(apart()).toBe("a");
    layer.stopUse();
    expect(apart()).toBe("a,b");
  });

  it("hears no change of its file, nor any act of edit, from a page the pointer is only over: it takes a press", async () => {
    const { layer, at, loaded } = moving([screen("a")], { use: true, editable: true });
    await at(1);
    loaded();
    await speaking(layer, "a");
    const edits: ScreenMessage = { v: 1, type: "edits", sha256: "a".repeat(64), edits: [] };
    const forged: ScreenMessage[] = [
      edits,
      { v: 1, type: "picked" },
      { v: 1, type: "editing", on: true },
      { v: 1, type: "screen" },
      { v: 1, type: "key", key: "h" },
    ];
    acting(false);
    layer.glance("a", true);
    expect(forged.map((message) => layer.inEdit("a", message))).toEqual(forged.map(() => false));
    // Pressed in, it is heard as long as it is the one selected in: words are typed for minutes.
    acting(true);
    expect(layer.inEdit("a", { v: 1, type: "picked" })).toBe(true);
    layer.picked("a");
    layer.editingIn("a");
    acting(false);
    expect(layer.inEdit("a", edits)).toBe(true);
    // Pressed away from, its words are still taken, then nothing until the next press.
    layer.unpick();
    expect(layer.inEdit("a", edits)).toBe(true);
    layer.editingIn(null);
    layer.glance("a", true);
    expect(layer.inEdit("a", edits)).toBe(false);
  });

  it("asks a page pressed away from to keep its words, and waits for it two seconds at most", async () => {
    const { layer, at, loaded } = moving([screen("a")], { use: true, editable: true });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    layer.glance("a", true);
    layer.editingIn("a");
    layer.unpick();
    await portsRead();
    expect(a.told.at(-1)).toMatchObject({ type: "unpick" });
    // Its words still come: they are taken. It says nothing: it holds the pointer no longer.
    layer.glance(null);
    expect(layer.inEdit("a")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, CHANNEL_LIMITS.answerMs + 50));
    layer.glance(null);
    expect(layer.inEdit("a")).toBe(false);
  });

  it("lets go a page pressed away from that says it still types, or types again: only its words are heard", async () => {
    const { layer, at, loaded } = moving([screen("a")], { use: true, editable: true });
    await at(1);
    loaded();
    await speaking(layer, "a");
    acting(true);
    layer.glance("a", true);
    layer.editingIn("a");
    const edits: ScreenMessage = { v: 1, type: "edits", sha256: "a".repeat(64), edits: [] };
    const typing = { v: 1, type: "editing", on: true } as const;
    expect([layer.inEdit("a", typing), layer.inEdit("a", edits)]).toEqual([true, true]);
    layer.unpick();
    expect(layer.inEdit("a", typing)).toBe(false);
    expect(layer.inEdit("a", { v: 1, type: "picked" })).toBe(false);
    expect(layer.inEdit("a", edits)).toBe(true);
    // Its words kept: the pointer, pressed elsewhere, is no longer its own.
    expect(layer.inEdit("a", { v: 1, type: "editing", on: false })).toBe(true);
    layer.editingIn(null);
    expect(layer.glanced).toBeNull();
    expect([layer.inEdit("a", typing), layer.inEdit("a", edits)]).toEqual([false, false]);
  });

  it("draws what the page in edit says is outlined over its own screen alone, and drops it once let go", async () => {
    const { layer, at, loaded } = moving([screen("a"), screen("b", { x: 450 })], {
      use: true,
      editable: true,
    });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    await speaking(layer, "b");
    const one = (name: string) =>
      layer.marks.querySelector<HTMLElement>(`[data-boardy="${name}"]`) as HTMLElement;
    const drawn = () =>
      ["hover", "parent", "selection", "size"].filter(
        (name) => one(name).style.display === "block",
      );
    const said: Extract<ScreenMessage, { type: "outlined" }> = {
      v: 1,
      type: "outlined",
      sha256: "a".repeat(64),
      at: { hover: 4, selected: [7] },
      hover: { x: 10, y: 20, w: 100, h: 40 },
      selected: {
        frames: [{ x: 300, y: 800, w: 200, h: 400 }],
        parent: { x: -50, y: 0, w: 1000, h: 844 },
        size: { w: 200, h: 400 },
      },
    };
    // Neither pointed at nor selected in; then played by the hand.
    layer.outline("a", said);
    layer.glance("a", false);
    layer.outline("a", said);
    expect(drawn()).toEqual([]);
    layer.glance(null);
    layer.glance("a", true);
    layer.outline("a", said);
    layer.outline("b", said);
    expect(drawn()).toEqual(["hover"]);
    expect([one("hover").style.left, one("hover").style.top]).toEqual(["10px", "20px"]);
    layer.picked("a");
    layer.outline("a", said);
    expect(drawn()).toEqual(["hover", "parent", "selection", "size"]);
    // Never past the screen, 390 by 844, whatever its page says; its size said as it is.
    expect(one("selection").style.width).toContain("90px");
    expect(one("selection").style.height).toContain("44px");
    expect([one("parent").style.left, one("parent").style.width]).toEqual([
      "0px",
      expect.stringContaining("390px"),
    ]);
    expect(one("size").textContent).toBe("200 × 400");
    // The pointer gone, what is selected stays; pressed away from, it goes.
    layer.glance(null);
    expect(drawn()).toEqual(["parent", "selection", "size"]);
    layer.unpick();
    layer.outline("a", said);
    expect(drawn()).toEqual([]);
    layer.picked("a");
    layer.outline("a", said);
    layer.refresh("a", false);
    await portsRead();
    a.port.postMessage({
      v: 1,
      type: "updated",
      n: a.told.findLast((one) => one.type === "update")?.n,
      done: false,
      moved: false,
      scroll: { x: 0, y: 0 },
    });
    await portsRead();
    // Its page laid again: drawn no more until the next one, asked for it, says where it is.
    expect(drawn()).toEqual([]);
    const next = await speaking(layer, "a");
    await portsRead();
    expect(next.told).toContainEqual({ v: 1, type: "pick", sha256: said.sha256, at: [7] } as never);
    layer.outline("a", said);
    expect(drawn()).toEqual(["parent", "selection", "size"]);
    layer.unpick();
    expect(drawn()).toEqual([]);
  });

  it("follows the elements the board's panel names, which gives their page no right", async () => {
    const { layer, at, loaded } = moving([screen("a"), screen("b", { x: 450 })], {
      use: true,
      editable: true,
    });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    await speaking(layer, "b");
    const said: unknown[] = [];
    layer.listen({
      heard: () => {},
      ready: () => {},
      rested: () => {},
      elements: (id, elements) => said.push([id, elements]),
    });
    const sha256 = "a".repeat(64);
    const box = (x: number) => ({ x, y: 0, w: 10, h: 10 });
    const outline = (
      hover: number | null,
      selected: number[],
    ): Extract<ScreenMessage, { type: "outlined" }> => ({
      v: 1,
      type: "outlined",
      sha256,
      at: { hover, selected },
      hover: hover === null ? null : box(hover),
      selected: selected.length ? { frames: selected.map(box), parent: null, size: null } : null,
    });
    const drawn = (name: string) =>
      [...layer.marks.querySelectorAll<HTMLElement>(`[data-boardy="${name}"]`)]
        .filter((one) => one.style.display === "block")
        .map((one) => one.style.left);
    // Said by a page nobody points at: nothing drawn, nothing told.
    layer.outline("a", outline(3, [5]));
    expect([drawn("hover"), drawn("selection"), said]).toEqual([[], [], []]);

    layer.pick("a", sha256, [5, 6]);
    layer.outline("a", outline(null, [5, 6]));
    layer.outline("a", outline(null, [5, 6]));
    expect(drawn("selection")).toEqual(["5px", "6px"]);
    layer.aim("a", sha256, 3);
    layer.outline("a", outline(3, [5, 6]));
    expect(drawn("hover")).toEqual(["3px"]);
    layer.preview("a", sha256, [5], { color: "red" });
    await portsRead();
    expect(a.told.filter((one) => one.type !== "paint")).toMatchObject([
      { type: "pick", sha256, at: [5, 6] },
      { type: "hover", sha256, at: 3 },
      { type: "preview", sha256, at: [5], values: { color: "red" } },
    ]);
    // Its page took the keyboard by itself: chosen by the board, it is not in edit for that.
    const frame = frameOf(layer, "a") as HTMLIFrameElement;
    Object.defineProperty(document, "activeElement", { value: frame, configurable: true });
    acting(false);
    const edits: ScreenMessage = { v: 1, type: "edits", sha256, edits: [] };
    const isHeard = [layer.hasKeyboard("a"), layer.inEdit("a", edits)];
    Reflect.deleteProperty(document, "activeElement");
    expect(isHeard).toEqual([true, false]);

    layer.aim("a", sha256, null);
    layer.pick("a", sha256, []);
    layer.outline("a", outline(3, [5]));
    expect([drawn("hover"), drawn("selection")]).toEqual([[], []]);
    expect(said).toEqual([
      ["a", { sha256, hover: null, selected: [5, 6] }],
      ["a", { sha256, hover: 3, selected: [5, 6] }],
      ["a", { sha256, hover: null, selected: [5, 6] }],
      ["a", { sha256, hover: null, selected: [] }],
    ]);
  });

  /** A page painted at the version 1 of its file, and the updates the board asks of it. */
  const written = async () => {
    const place = screen("a", { url: "https://screens.test/a.html?v=1.x" });
    const { layer, at, loaded } = moving([place], { use: true, editable: true });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    await a.painted();
    const pages = () => [...layer.root.querySelectorAll("iframe")];
    const [page] = pages();
    const write = async (version: number, byAgent = true) => {
      place.url = `https://screens.test/a.html?v=${version}.x`;
      layer.refresh("a", byAgent);
      await portsRead();
      return a.told.filter((one) => one.type === "update").at(-1) as unknown as {
        n: number;
        url: string;
        again: boolean;
        refused: boolean;
      };
    };
    const answer = async (n: number, done: boolean, moved = false) => {
      a.port.postMessage({ v: 1, type: "updated", n, done, moved, scroll: { x: 0, y: 40 } });
      await portsRead();
    };
    return { layer, a, page, pages, write, answer, loaded };
  };

  it("asks a page whose file was written to show it in place, and leaves it there once it has", async () => {
    const { page, pages, write, answer } = await written();
    const src = page?.getAttribute("src");
    const asked = await write(2);
    expect(asked).toMatchObject({ url: "https://screens.test/a.html?v=2.x", again: false });
    // An answer to nothing asked is none: a page is not believed on when it is to be laid again.
    await answer(asked.n + 1, false);
    await answer(asked.n, true);
    await answer(asked.n, false);
    expect(pages()).toEqual([page as HTMLIFrameElement]);
    expect(page?.getAttribute("src")).toBe(src as string);
    // Two changes since what it shows: one may be of what it loads, so it is laid again.
    expect((await write(4)).again).toBe(true);
  });

  it("tells nobody let go of what is selected in a page laid again, unless they do meanwhile", async () => {
    const { layer, write, answer } = await written();
    const said: unknown[] = [];
    layer.listen({
      heard: () => {},
      ready: () => {},
      rested: () => {},
      elements: (_, elements) => said.push(elements.selected),
    });
    const sha256 = "a".repeat(64);
    layer.picked("a");
    layer.outline("a", {
      v: 1,
      type: "outlined",
      sha256,
      at: { hover: null, selected: [7] },
      hover: null,
      selected: { frames: [{ x: 0, y: 0, w: 1, h: 1 }], parent: null, size: null },
    });
    await answer((await write(2)).n, false);
    expect(said).toEqual([[7]]);
    layer.unpick();
    expect(said).toEqual([[7], []]);
    const next = await speaking(layer, "a");
    await portsRead();
    expect(next.told.some((one) => one.type === "pick")).toBe(false);
  });

  it("tells a page what the panel picked again once it shows the file written since", async () => {
    const { layer, a, write, answer } = await written();
    const picks = () => a.told.filter((one) => one.type === "pick").length;
    // The version the API just wrote, which the page does not show yet.
    layer.pick("a", "b".repeat(64), [5]);
    await answer((await write(2)).n, true);
    await waitFor(() => expect(picks()).toBe(2));
    // Laid again, it hears it once it listens.
    await answer((await write(3)).n, false);
    const next = await speaking(layer, "a");
    await portsRead();
    expect(next.told.filter((one) => one.type === "pick").length).toBe(1);
    // Let go of, it is told no more.
    layer.unpick();
    layer.ready("a");
    await portsRead();
    expect(next.told.filter((one) => one.type === "pick").length).toBe(1);
  });

  it("lays again a page that cannot, the one before over it until it has painted, scrolled as it was", async () => {
    const { layer, page, pages, write, answer, loaded } = await written();
    await answer((await write(2)).n, false);
    const next = frameOf(layer, "a") as HTMLIFrameElement;
    expect(pages().map((one) => [one === next, one === page])).toEqual([
      [true, false],
      [false, true],
    ]);
    expect([next.getAttribute("src"), next.title, page?.title]).toEqual([
      "https://screens.test/a.html?v=2.x",
      "Écran a",
      "",
    ]);
    const b = await speaking(layer, "a");
    await portsRead();
    expect(b.told).toContainEqual({ v: 1, type: "scroll", x: 0, y: 40 } as never);
    loaded();
    // Shown, and not painted yet: it stood blank in the place of the one before it.
    expect([next.dataset.shown, next.dataset.painted]).toEqual(["1", undefined]);
    // Their number alone: a matcher that fails on a frame prints its whole window, without end.
    expect(pages().length).toBe(2);
    await b.painted();
    expect(pages().length).toBe(1);
    expect(pages()[0] === next).toBe(true);
  });

  it("asks for no frame once the board is left, a page still to be laid again", async () => {
    const place = screen("a", { url: "https://screens.test/a.html?v=1.x" });
    const { layer, at, loaded, zooming } = moving([place]);
    await at(1);
    loaded();
    const { port, told } = await speaking(layer, "a");
    place.url = "https://screens.test/a.html?v=2.x";
    layer.refresh("a", false);
    await portsRead();
    const { n } = told.filter((one) => one.type === "update").at(-1) as unknown as { n: number };
    const { requestAnimationFrame } = globalThis;
    const asked: FrameRequestCallback[] = [];
    globalThis.requestAnimationFrame = (turn) => {
      asked.push(turn);
      return requestAnimationFrame(turn);
    };
    try {
      // Nothing is laid while the view zooms: the page waits for the next frame, then for the one after.
      let step = 0;
      const zoom = () => zooming(1 + (++step % 9) / 10);
      // The first is the view as drawn, the second a step of the gesture.
      zoom();
      zoom();
      const gesture = setInterval(zoom, 1);
      port.postMessage({
        v: 1,
        type: "updated",
        n,
        done: false,
        moved: false,
        scroll: { x: 0, y: 0 },
      });
      // The layer's turn is the one function asked for again: a board another test left asks for its own.
      const turns = () => asked.filter((turn, at) => asked.indexOf(turn) !== at);
      await waitFor(() => expect(turns().length).toBeGreaterThan(0));
      clearInterval(gesture);
      expect(frameOf(layer, "a")?.getAttribute("src")).toContain("v=1");
      layer.dispose();
      const [turn] = turns();
      const before = asked.filter((one) => one === turn).length;
      // The one already asked for comes, and asks for no other.
      for (let frame = 0; frame < 3; frame++)
        await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(asked.filter((one) => one === turn).length).toBe(before);
    } finally {
      globalThis.requestAnimationFrame = requestAnimationFrame;
    }
  });

  it("looks at nothing more once the board is left, a page still waiting for its package", async () => {
    const { layer, at, frames } = moving([screen("a")]);
    let looks = 0;
    layer.takeShells({
      shellFor: () => null,
      packageOf: async () => null,
      failed: () => undefined,
      want: () => {
        looks++;
      },
      coming: () => true,
      reading: () => false,
      shellAddress: () => null,
    });
    await at(1);
    expect(frames()).toEqual([]);
    layer.dispose();
    const were = looks;
    // Past the time a page is waited for (`PACKAGE_WAIT_MS`).
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect(looks).toBe(were);
  });

  it("lays pages again a few at once, as a part of them all is written", async () => {
    const ids = Array.from({ length: 12 }, (_, index) => `s${index}`);
    const places = ids.map((id, index) =>
      screen(id, { x: index * 450, url: `https://screens.test/${id}.html?v=1.x` }),
    );
    const { layer, at, loaded, frames } = moving(places, { use: true, editable: true });
    // Each laid and loaded, wherever the view goes; the view then rests on the first ones.
    for (let turn = 0; turn < 12 && frames().length < 12; turn++) {
      await at(0.6, turn * 450);
      loaded();
    }
    expect(frames().length).toBe(12);
    await at(0.6, 0);
    const pages = [];
    for (const id of ids) pages.push(await speaking(layer, id));
    for (const [index, place] of places.entries()) {
      place.url = `https://screens.test/${ids[index]}.html?v=2.x`;
      layer.refresh(place.id, true);
    }
    await portsRead();
    for (const { port, told } of [...pages].reverse()) {
      const { n } = told.filter((one) => one.type === "update").at(-1) as unknown as { n: number };
      const scroll = { x: 0, y: 0 };
      port.postMessage({ v: 1, type: "updated", n, done: false, moved: false, scroll });
    }
    await portsRead();
    const again = () =>
      ids.filter((id) => frameOf(layer, id)?.getAttribute("src")?.includes("v=2"));
    const first = again().length;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(8);
    // Pointed at, used or picked in meanwhile, one is laid again first: words typed in the page it
    // shows would go with it.
    const [glanced, used, picked] = ids.filter((id) => !again().includes(id));
    layer.glance(glanced as string, true);
    expect(again()).toContain(glanced as string);
    expect(layer.glanced).toBeNull();
    layer.pick(picked as string, "a".repeat(64), [1]);
    expect(again()).toContain(picked as string);
    layer.use(used as string);
    expect(again()).toContain(used as string);
    layer.stopUse();
    // One far out of view gave the link to one in it: it is laid as the view is looked at next.
    for (let turn = 0; turn < 12 && again().length < 12; turn++) {
      loaded();
      await at(0.6, turn * 450);
    }
    expect(again().length).toBe(12);
  });

  it("lets the page before go once its screen is too small to be live, while it stands over the next", async () => {
    const place = screen("a", { url: "https://screens.test/a.html?v=1.x" });
    const { layer, at, loaded } = moving([place]);
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    await a.painted();
    place.url = "https://screens.test/a.html?v=2.x";
    layer.refresh("a", true);
    await portsRead();
    const { n } = a.told.at(-1) as unknown as { n: number };
    a.port.postMessage({
      v: 1,
      type: "updated",
      n,
      done: false,
      moved: false,
      scroll: { x: 0, y: 0 },
    });
    await portsRead();
    // Zoomed away from: its still shows in its place, and neither page would stay painted.
    await at(0.1);
    const pages = [...layer.root.querySelectorAll<HTMLElement>("[data-screen='a'] iframe")];
    // Once the canvas drew that still, and no sooner: gone before, its screen stood blank a frame.
    expect(pages.map((one) => one.style.visibility)).toEqual([""]);
    await at(0.1);
    expect(pages.map((one) => one.style.visibility)).toEqual(["hidden"]);
  });

  it("counts what the page before still posts, and hears nothing of it", async () => {
    const { layer, page, pages, write, answer } = await written();
    const source = page?.contentWindow ?? null;
    await answer((await write(2)).n, false);
    const next = await speaking(layer, "a");
    const post = () =>
      layer.said(new MessageEvent("message", { data: { type: "boardy:ready" }, source }));
    post();
    expect(next.given).toHaveLength(1);
    expect(pages()).toHaveLength(2);
    for (let n = 0; n < CHANNEL_LIMITS.messagesPerSecond * 2; n++) post();
    expect(pages()).toHaveLength(0);
  });

  it("sends the words of a change refused again, and hears them from a page let go since, until it answers", async () => {
    const { layer, a, write, answer } = await written();
    acting(false);
    const edits: ScreenMessage = { v: 1, type: "edits", sha256: "a".repeat(64), edits: [] };
    layer.ownEditing("a");
    await answer((await write(2)).n, true);
    expect(layer.inEdit("a", edits)).toBe(false);
    layer.ownEdited("a", null);
    await portsRead();
    const asked = a.told.at(-1) as unknown as { n: number; refused: boolean };
    expect(asked.refused).toBe(true);
    expect([layer.inEdit("a", edits), layer.inEdit("a", { v: 1, type: "picked" })]).toEqual([
      true,
      false,
    ]);
    // Once: heard, then refused again, it is not a way for a page to write its file by itself.
    layer.ownEditing("a");
    expect(layer.inEdit("a", edits)).toBe(false);
    layer.ownEdited("a", null);
    expect(layer.inEdit("a", edits)).toBe(false);
    await portsRead();
    const last = a.told.at(-1) as unknown as { n: number };
    await answer(last.n, true);
    expect(layer.inEdit("a", edits)).toBe(false);
  });

  it("leaves a page be when its still alone was drawn again", async () => {
    let still: string | null = null;
    const place = screen("a", { url: "https://screens.test/a.html?v=1.x" });
    const { layer, at, loaded } = moving([place], {
      use: true,
      editable: true,
      stillOf: () => still,
    });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    layer.glance("a", true);
    still = "https://screens.test/images/a/large.png?v=2";
    layer.refresh("a", false);
    await portsRead();
    expect(a.told.filter((one) => one.type === "update")).toEqual([]);
    expect(frameOf(layer, "a") === null).toBe(false);
  });

  it("takes a page off as its screen comes to be shown by its still, and lays it again once it is not", async () => {
    let still: string | null = null;
    const { layer, at, frames } = moving([screen("a")], { stillOf: () => still });
    await at(1);
    expect(frames()).toEqual(["a"]);
    still = "https://screens.test/images/a/large.png?v=1";
    layer.refresh("a", false);
    await at(1);
    expect(frames()).toEqual([]);
    still = null;
    await at(1);
    expect(frames()).toEqual(["a"]);
  });

  it("lays a page again for its own change when that moved its elements' places in the file", async () => {
    const { layer, pages, write, answer } = await written();
    layer.ownEditing("a");
    layer.ownEdited("a", "b".repeat(64));
    await answer((await write(2, false)).n, false, true);
    expect(pages()).toHaveLength(2);
  });

  it("never lays a page again for its own change", async () => {
    const { layer, page, pages, write, answer } = await written();
    layer.ownEditing("a");
    layer.ownEdited("a", "b".repeat(64));
    await answer((await write(2, false)).n, false);
    expect(pages()).toEqual([page as HTMLIFrameElement]);
    // An agent's meanwhile is another's.
    await answer((await write(3)).n, false);
    expect(pages()).toHaveLength(2);
  });

  it("lays a page again for a change of another's that follows its own at once", async () => {
    const { layer, page, pages, write, answer } = await written();
    // Two of its own, the second before the first came back.
    for (const sha256 of ["b", "c"]) {
      layer.ownEditing("a");
      layer.ownEdited("a", sha256.repeat(64));
    }
    for (const version of [2, 3]) await answer((await write(version, false)).n, false);
    expect(pages()).toEqual([page as HTMLIFrameElement]);
    // The third is no change of the page's: a colleague's, or the board's own undo.
    await answer((await write(4, false)).n, false);
    expect(pages()).toHaveLength(2);
  });

  it("plays no press of a page where another stands, and hears a drag to its end once the glance is gone", async () => {
    const { layer, at, loaded } = moving([screen("a"), screen("b", { x: 450 })], {
      use: true,
      editable: true,
    });
    await at(1);
    loaded();
    await speaking(layer, "a");
    acting(true);
    layer.glance("a", true);
    hits(() => frameOf(layer, "b"));
    for (const type of ["press", "menu"])
      expect(layer.handedAt("a", { type, x: 500, y: 10 })).toBeNull();
    // A drag goes past the page's edge; a wheel in the middle of it takes the glance back.
    expect(layer.handedAt("a", { type: "move", x: 500, y: 10 }, true)).not.toBeNull();
    layer.glance(null);
    expect(layer.handedAt("a", { type: "release", x: 500, y: 10 }, true)).not.toBeNull();
    expect(layer.handedAt("a", { type: "release", x: 500, y: 10 })).toBeNull();
  });

  it("drags nothing for a page that says it was pressed when the person pressed nothing", async () => {
    const { layer, at, loaded } = moving([screen("a")], { use: true, editable: true });
    await at(1);
    loaded();
    await speaking(layer, "a");
    hits(() => frameOf(layer, "a"));
    layer.glance("a", true);
    const move = { type: "move", x: 200, y: 200 };
    const drag = () => {
      layer.handedAt("a", { type: "press", x: 10, y: 10 });
      return layer.handedAt("a", move, true);
    };
    acting(false);
    expect(drag()).toBeNull();
    // The browser may say the press a moment after the page: the drag goes on from there, and to its
    // end, however long it lasts.
    acting(true);
    expect(layer.handedAt("a", move, true)).not.toBeNull();
    acting(false);
    expect(layer.handedAt("a", move, true)).not.toBeNull();
    // The next press is its own.
    expect(drag()).toBeNull();
  });

  it("hears a wheel to its end from the page it began in, however far the view went, and from no other", async () => {
    const pages = [screen("a"), screen("b", { x: 450 })];
    const { layer, at, panning, loaded } = moving(pages, { use: true });
    await at(1);
    loaded();
    for (const id of ["a", "b"]) {
      await speaking(layer, id);
      const [x, width] = id === "a" ? [0, 390] : [450, 390];
      const frame = frameOf(layer, id) as HTMLIFrameElement;
      frame.getBoundingClientRect = () => new DOMRect(x, 0, width, 844);
    }
    acting(false);
    const wheel = { type: "wheel", x: 10, y: 10 };
    const pinch = { ...wheel, ctrl: true };
    layer.point({ x: 20, y: 20 });
    layer.glance("a");
    expect(layer.handedAt("a", wheel)).not.toBeNull();
    // The first wheel took the glance back; the browser gives the rest of the gesture to its page.
    layer.glance(null);
    const heard = (id: string) => [wheel, pinch].map((one) => layer.handedAt(id, one) !== null);
    expect([heard("a"), heard("b")]).toEqual([
      [true, true],
      [false, false],
    ]);
    // The view moved on: another page stands under the pointer, and has it.
    const gone = frameOf(layer, "a") as HTMLIFrameElement;
    gone.getBoundingClientRect = () => new DOMRect(0, -2000, 390, 844);
    layer.glance("b");
    expect(heard("a")).toEqual([true, true]);
    expect(gone.hasAttribute("inert")).toBe(true);
    // Played where it began, wherever that page says it went on.
    expect(layer.handedAt("a", { ...wheel, x: 300 })).toEqual({ clientX: 10, clientY: 10 });
    // Another page passing under the pointer does not take the gesture, whatever it says: that it is
    // ready had it handed the pointer.
    const passing = frameOf(layer, "b") as HTMLIFrameElement;
    passing.getBoundingClientRect = () => new DOMRect(0, 0, 390, 844);
    gone.getBoundingClientRect = () => new DOMRect(450, 0, 390, 844);
    panning(1);
    for (const id of ["b", null]) {
      layer.glance(id);
      expect([heard("b"), heard("a")]).toEqual([
        [false, false],
        [true, true],
      ]);
    }
    // The hand trembles, then moves: the browser gives the next wheel to what the pointer is on.
    layer.glance(null);
    layer.point({ x: 12, y: 8 });
    expect(layer.handedAt("a", wheel)).not.toBeNull();
    layer.point({ x: 40, y: 40 });
    expect([heard("a"), heard("b")]).toEqual([
      [false, false],
      [true, true],
    ]);
    expect(gone.hasAttribute("inert")).toBe(true);
    // Used in place, a page has the pointer whole, and the board sees none of its moves.
    layer.use("b");
    for (const place of [
      { x: 50, y: 50 },
      { x: 300, y: 700 },
    ])
      expect(layer.handedAt("b", { ...pinch, ...place })).toEqual({
        clientX: place.x,
        clientY: place.y,
      });
  });

  it("leaves the page a wheel began in as it is while it goes on, though written meanwhile", async () => {
    const { layer, page, write, answer } = await written();
    if (!page) throw new Error("no page");
    acting(false);
    page.getBoundingClientRect = () => new DOMRect(0, 0, 390, 844);
    layer.point({ x: 200, y: 300 });
    layer.handedAt("a", { type: "wheel", x: 200, y: 300 });
    await answer((await write(2)).n, false);
    const isSame = () => frameOf(layer, "a") === page;
    expect(isSame()).toBe(true);
    layer.point({ x: 260, y: 300 });
    await waitFor(() => expect(isSame()).toBe(false));
  });

  it("keeps the page a wheel began in under the pointer once its screen leaves it, its still in its place", async () => {
    const { layer, at, zooming, panning, loaded } = moving([screen("a")], { use: true });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    await a.painted();
    acting(false);
    const frame = frameOf(layer, "a") as HTMLIFrameElement;
    frame.getBoundingClientRect = () => new DOMRect(0, 0, 390, 844);
    const { style } = frame;
    const stands = () => [frame.dataset.painted, style.translate, style.pointerEvents];
    zooming(1);
    layer.point({ x: 200, y: 300 });
    layer.glance("a");
    layer.handedAt("a", { type: "wheel", x: 200, y: 300 });
    panning(1);
    expect(stands()).toEqual(["1", "", ""]);
    // Its edge comes to the pointer: its still first, then the page out of its place.
    panning(170);
    expect(stands()).toEqual([undefined, "", ""]);
    panning(2000);
    expect([...stands(), style.zIndex]).toEqual([undefined, "2000px 0px", "none", "-1"]);
    // Unseen there, or a second copy of the screen would follow the pointer; never wholly
    // transparent, or the compositor would give it no wheel.
    expect(Number(style.opacity)).toBeGreaterThan(0);
    expect(Number(style.opacity)).toBeLessThan(0.01);
    // The point the wheel began on stays under the pointer as the view zooms.
    zooming(0.5);
    expect(style.translate).toBe("2200px 300px");
    expect(style.visibility).toBe("");
    // Its screen comes back under the pointer: the page is in its place, and asked to paint again.
    zooming(1);
    panning(0);
    panning(1);
    expect([...stands(), style.zIndex, style.opacity]).toEqual([undefined, "", "", "", "1"]);
    await a.painted();
    expect(frame.dataset.painted).toBe("1");
    // As it is once the hand moves, wherever its screen went.
    panning(1999);
    panning(2000);
    expect(stands()).toEqual([undefined, "1999px 0px", "none"]);
    layer.point({ x: 260, y: 300 });
    expect(stands()).toEqual([undefined, "", ""]);
  });

  it("gives that page its place back once the view rests with the pointer on it, near its edge too, or once no turn came for a while", async () => {
    for (const [zoom, far, rollMs] of [
      [1, 180, 60_000],
      // Too small to show its page, but for the pointer on it.
      [0.3, 60, 60_000],
      [1, 2000, 200],
    ] as const) {
      const tuning = { ...LIVE_TUNING, rollMs };
      const { layer, at, panning, zooming, loaded } = moving([screen("a")], { use: true, tuning });
      await at(1);
      loaded();
      await speaking(layer, "a");
      acting(false);
      const frame = frameOf(layer, "a") as HTMLIFrameElement;
      frame.getBoundingClientRect = () => new DOMRect(0, 0, 390, 844);
      zooming(zoom);
      const from = { x: 200 * zoom, y: 300 * zoom };
      layer.point(from);
      layer.glance("a");
      layer.handedAt("a", { type: "wheel", ...from });
      layer.glance(null);
      for (const x of [1, far, far + 1]) panning(x);
      const isParked = () => frame.style.pointerEvents === "none";
      expect(isParked()).toBe(true);
      const rests: unknown[] = [];
      const rested = () => rests.push([isParked(), frame.style.visibility]);
      const nothing = () => {};
      layer.listen({ elements: nothing, heard: nothing, ready: nothing, rested });
      // Its screen out from under the pointer, it waits there for what fingers at rest may add.
      await waitFor(() => expect(rests).toEqual([[far === 2000, ""]]));
      await waitFor(() => expect([isParked(), frame.style.translate]).toEqual([false, ""]));
      layer.dispose();
    }
  });

  it("keeps a page in its place through every zoom about the pointer, however fast", async () => {
    const { layer, at, looking, loaded } = moving([screen("a")], { use: true });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    await a.painted();
    acting(false);
    const frame = frameOf(layer, "a") as HTMLIFrameElement;
    frame.getBoundingClientRect = () => new DOMRect(0, 0, 390, 844);
    const pointer = { x: 200, y: 300 };
    looking({ x: 0, y: 0, zoom: 1 });
    layer.point(pointer);
    layer.handedAt("a", { type: "wheel", ...pointer });
    for (const zoom of [1.3, 1.8, 2.6, 1.7, 1.1, 1]) {
      looking({ x: pointer.x - pointer.x / zoom, y: pointer.y - pointer.y / zoom, zoom });
      expect([frame.dataset.painted, frame.style.translate]).toEqual(["1", ""]);
    }
    layer.dispose();
  });

  it("gives that page its place back as the pointer moves in another it was handed to", async () => {
    const pages = [screen("a"), screen("b", { x: 450 })];
    const { layer, at, panning, zooming, loaded } = moving(pages, { use: true });
    await at(1);
    loaded();
    await speaking(layer, "a");
    const b = await speaking(layer, "b");
    acting(false);
    const frame = frameOf(layer, "a") as HTMLIFrameElement;
    frame.getBoundingClientRect = () => new DOMRect(0, 0, 390, 844);
    zooming(1);
    layer.point({ x: 200, y: 300 });
    layer.handedAt("a", { type: "wheel", x: 200, y: 300 });
    for (const x of [1, 450, 451]) panning(x);
    const isParked = () => frame.style.pointerEvents === "none";
    // Said by a page the pointer was not handed to, it is not believed.
    b.port.postMessage({ v: 1, type: "moved" });
    await portsRead();
    expect(isParked()).toBe(true);
    layer.glance("b");
    b.port.postMessage({ v: 1, type: "moved" });
    await portsRead();
    expect(isParked()).toBe(false);
    layer.dispose();
  });

  it("counts the shell's words with the rest, and gives a page read again no new allowance", async () => {
    const { layer, at, frames, loaded } = moving([screen("a")], { use: true, editable: true });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    const source = frameOf(layer, "a")?.contentWindow ?? null;
    for (let n = 0; n < CHANNEL_LIMITS.messagesPerSecond; n++) {
      layer.said(new MessageEvent("message", { data: { type: "boardy:shell" }, source }));
      // Its change refused, the board reads the page again.
      if (n % 100 === 0) layer.ownEdited("a", null);
    }
    for (let n = 0; n < CHANNEL_LIMITS.messagesPerSecond / 2; n++) a.ready();
    expect(frames()).toEqual([]);
  });

  it("tells a page where the pointer stands in it, again as the view moves under it", async () => {
    const { layer, at, loaded } = moving([screen("a")], { use: true, editable: true });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    layer.glance("a", true, { x: 30, y: 40 });
    layer.glance("a", true, { x: 35, y: 40 });
    await portsRead();
    expect(a.told.filter((one) => one.type === "glance")).toMatchObject([
      { on: true, edit: true, at: { x: 30, y: 40 } },
      { on: true, edit: true, at: { x: 35, y: 40 } },
    ]);
  });

  it("takes away a page that floods, its still in its place until it is written again", async () => {
    const { layer, at, frames, loaded } = moving([screen("a")], { use: true, editable: true });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    layer.glance("a", true);
    for (let n = 0; n < CHANNEL_LIMITS.messagesPerSecond * 2; n++) a.ready();
    expect(frames()).toEqual([]);
    expect([layer.glanced, layer.inEdit("a")]).toEqual([null, false]);
    await at(1);
    expect(frames()).toEqual([]);
    layer.refresh("a", false);
    await at(1);
    expect(frames()).toEqual(["a"]);
  });

  it("lets the screen looked at go first: a page laid ahead gives it the link", async () => {
    const { at, frames } = moving([
      screen("a"),
      screen("b", { x: 450 }),
      screen("c", { x: 900 }),
      screen("x", { x: 20_000, w: 1440, h: 900 }),
      screen("y", { x: 21_500, w: 1440, h: 900 }),
    ]);
    await at(0.3);
    // Two read at once, still loading: as many as the link carries for pages laid ahead.
    expect(frames()).toHaveLength(2);
    // Zoomed onto two wide screens: both read at once, a page laid ahead giving up the link.
    await at(0.5, 19_800);
    expect(
      frames()
        .filter((id) => id === "x" || id === "y")
        .sort(),
    ).toEqual(["x", "y"]);
    expect(frames()).toHaveLength(3);
  });

  it("lays the page of the screen under the pointer as a zoom starts", async () => {
    const { layer, at, frames, zooming } = moving(
      ["a", "b", "c", "d", "e"].map((id, index) => screen(id, { x: index * 450 })),
    );
    await at(0.3);
    expect(frames()).not.toContain("a");
    layer.point({ x: 195 * 0.3, y: 422 * 0.3 });
    zooming(0.3);
    zooming(0.33);
    // Laid in the gesture's first frame, before the view rests: it may load as the zoom goes on.
    expect(frames()).toContain("a");
  });

  it("never gives way a page seen before one never looked at", async () => {
    // a in view; p just past its right edge, laid ahead and never in view; b far away.
    const { at, frames, loaded } = moving(
      [screen("a"), screen("p", { x: 1700 }), screen("b", { x: 60_000 })],
      { tuning: { ...LIVE_TUNING, max: 2 } },
    );
    await at(1);
    loaded();
    expect(frames().sort()).toEqual(["a", "p"]);
    // The view gone to b: a, seen and farther, stays; p, never looked at, gives its place.
    await at(1, 59_800);
    expect(frames().sort()).toEqual(["a", "b"]);
  });

  it("keeps as many pages as it may of a board of 46 screens, each looked at once", async () => {
    const { at, frames, loaded } = moving(
      Array.from({ length: 46 }, (_, index) => screen(`s${index}`, { x: index * 2000 })),
    );
    for (let index = 0; index < 46; index++) {
      await at(1, index * 2000);
      loaded();
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    expect(frames().length).toBe(LIVE_TUNING.max);
    expect(LIVE_TUNING.max).toBe(33);
  });

  it("shows a live page once it has loaded and said it is there, never by the clock", async () => {
    const { layer, at } = moving([screen("b")]);
    await at(1);
    const frame = frameOf(layer, "b");
    expect(frame?.dataset.shown).toBeUndefined();
    // Loaded alone, it may be a refusal or an address no longer served, which says nothing.
    frame?.dispatchEvent(new Event("load"));
    expect(frame?.dataset.shown).toBeUndefined();
    layer.ready("b");
    expect(frame?.dataset.shown).toBe("1");
  });

  it("shows at once, see-through, the page of a screen used in place: its presses are its own", async () => {
    const { layer, at } = moving([screen("a")], { use: true });
    await at(1);
    const frame = layer.root.querySelector<HTMLElement>("iframe");
    expect(frame?.dataset.shown).toBeUndefined();
    expect(layer.use("a")).toBe(true);
    expect(frame?.dataset.shown).toBe("1");
    // Its still shows through until it has painted.
    const a = await speaking(layer, "a");
    expect(frame?.dataset.painted).toBeUndefined();
    await a.painted();
    expect(frame?.dataset.painted).toBe("1");
  });

  it("keeps a page laid wherever the view goes, hidden while its screen is too small to be live", async () => {
    const { layer, at } = moving([screen("a")]);
    await at(1);
    const frame = layer.root.querySelector("iframe");
    expect(frame).not.toBeNull();
    // Zoomed out, too small to be live: hidden, its still showing in its place. Taken away, its
    // page was read again each time the view came back, and a heavy one never ended loading.
    await at(0.3);
    expect(layer.root.querySelector("iframe")).toBe(frame);
    expect(frame?.style.visibility).toBe("hidden");
    // Too small to wear a name, then far out of the view: its name goes, its page stays.
    await at(0.1);
    await at(1, 50_000);
    expect(layer.root.querySelector("iframe")).toBe(frame);
    await at(1);
    expect(layer.root.querySelector("iframe")).toBe(frame);
    expect(frame?.style.visibility).toBe("");
  });

  it("gives a page its ground once it says it has painted in the view, never by the clock", async () => {
    const { layer, at, loaded } = moving([screen("a")]);
    await at(1);
    const frame = frameOf(layer, "a");
    const hasGround = () => frame?.dataset.painted === "1";
    await at(1, 50_000);
    loaded();
    const a = await speaking(layer, "a");
    // Shown all the same, see-through: the still it stands over shows until it has painted.
    expect(frame?.dataset.shown).toBe("1");
    expect(await a.askedToPaint()).toBeUndefined();
    await at(1);
    const first = await a.askedToPaint();
    expect(first).toBeDefined();
    expect(hasGround()).toBe(false);
    await a.painted();
    expect(hasGround()).toBe(true);
    // Hidden, or out of the view again, the browser may drop what it had painted.
    await at(0.3);
    expect(hasGround()).toBe(false);
    await at(1);
    // Asked anew: what it answers late to the time before says nothing of this one.
    await a.painted(first);
    expect(hasGround()).toBe(false);
    await a.painted();
    expect(hasGround()).toBe(true);
    await at(1, 50_000);
    expect(hasGround()).toBe(false);
  });

  it("asks a page a person acts in to say so without what it still loads, each time it comes back", async () => {
    for (const act of ["use", "editingIn"] as const) {
      // It never loads whole: one of its files never comes.
      const { layer, at } = moving([screen("a")], { use: true, editable: true });
      await at(1);
      const a = await speaking(layer, "a");
      expect(await a.askedToPaint()).toBeUndefined();
      layer[act]("a");
      await a.painted();
      expect(frameOf(layer, "a")?.dataset.painted).toBe("1");
      await at(1, 50_000);
      await at(1);
      await a.painted();
      expect(frameOf(layer, "a")?.dataset.painted).toBe("1");
      const asked = a.told.filter((one) => one.type === "paint");
      expect([asked.length > 0, asked.every(({ whole }) => !whole)]).toEqual([true, true]);
      layer.dispose();
    }
  });

  it("leaves the still of a screen too small to be live over its page, whatever that page says", async () => {
    const { layer, at, loaded } = moving([screen("a")], { use: true, editable: true });
    await at(1);
    loaded();
    const a = await speaking(layer, "a");
    await a.painted();
    await at(0.3);
    layer.editingIn("a");
    await a.painted();
    expect(frameOf(layer, "a")?.dataset.painted).toBeUndefined();
  });

  it("promotes the layer while the view pans close up, and lets it go at rest", async () => {
    const { layer, at, panning } = moving([screen("a")]);
    await at(1);
    const world = frameOf(layer, "a")?.closest<HTMLElement>("[data-screen]")?.parentElement;
    panning(40);
    panning(80);
    expect(world?.style.willChange).toBe("transform");
    await waitFor(() => expect(world?.style.willChange).toBe(""));
  });

  it("hides again a page too small to be live once the pointer has left its screen", async () => {
    const { layer, at, loaded } = moving([screen("a")], { use: true, editable: true });
    await at(0.3);
    loaded();
    await speaking(layer, "a");
    const frame = frameOf(layer, "a");
    expect(frame?.style.visibility).toBe("hidden");
    layer.glance("a", true);
    layer.scan();
    expect(frame?.style.visibility).toBe("");
    layer.glance(null);
    layer.scan();
    expect(frame?.style.visibility).toBe("hidden");
  });

  it("shows a page it holds while the view still zooms, the layer promoted", async () => {
    const { layer, at, zooming } = moving([screen("a")]);
    await at(0.3);
    const frame = frameOf(layer, "a");
    expect(frame?.style.visibility).toBe("hidden");
    // No pointer over it: its screen stood soft, its page held hidden, until the gesture ended.
    zooming(0.6);
    zooming(0.7);
    layer.scan();
    expect(frame?.style.visibility).toBe("");
    expect(frame?.closest<HTMLElement>("[data-screen]")?.parentElement?.style.willChange).toBe(
      "transform",
    );
  });

  it("reads two pages at a time while none has loaded, the nearest to the view's middle first, then more once one loaded fast", async () => {
    // Five screens side by side in the view, its middle at 800: b then c stand nearest.
    const { layer, at, frames } = moving(
      ["a", "b", "c", "d", "e"].map((id, index) => screen(id, { x: index * 450 })),
    );
    await at(1);
    // Read all together on a slow link, the one a person looks at waited behind the others:
    // twelve at once took 35 to 63 s each where one alone took 10 (13/12/2026).
    expect(frames().sort()).toEqual(["b", "c"]);
    layer.root.querySelector("[data-screen='b'] iframe")?.dispatchEvent(new Event("load"));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    // One loaded at once: the link is fast, the others are read together.
    expect(frames().sort()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("gives way, past the pages it may hold, those that show nothing first", async () => {
    const { at, frames } = moving(
      [
        screen("a"),
        screen("b", { x: 500 }),
        screen("c", { x: 60_000 }),
        screen("d", { x: 60_500 }),
      ],
      { tuning: { ...LIVE_TUNING, max: 2 } },
    );
    await at(1);
    expect(frames().sort()).toEqual(["a", "b"]);
    // The view gone to two others: the first two, out of sight, give them their place.
    await at(1, 60_000);
    expect(frames().sort()).toEqual(["c", "d"]);
  });

  it("follows a rename (BRD-05)", async () => {
    const { layer, byId } = await shown([screen("a")]);
    byId.set("a", screen("a", { name: "Panier" }));
    layer.rename("a");
    expect(layer.root.querySelector("iframe")?.title).toBe("Panier");
  });
});

describe("a screen resized", () => {
  it("drops its image of the old width at once: it waits for the one drawn at the new", () => {
    const a = screen("a", { previewUrl: "https://s/a.png", previewVersion: "t1" });
    const after = applyChanges(snapshotOf(a), [
      { type: "screen.resize", id: "a", x: 0, y: 0, w: 1024, h: 844 },
    ]).snapshot.screens.get("a");
    expect([after?.previewUrl, after?.previewVersion]).toEqual([null, null]);
  });

  it("shows its size under it while it alone is selected", async () => {
    const screens = [screen("a"), screen("b", { x: 450 })];
    const layer = new LiveLayer({
      urlOf: () => null,
      nameOf: () => "",
      page: () => ({ screens, view: VIEW }),
      canvas: { open: () => {}, mark: () => {} },
    });
    const said = () => layer.marks.querySelector("[data-screen-size]")?.textContent;
    // Selected before anything is laid around it: said as soon as it is.
    layer.select(["a"]);
    layer.scan();
    expect(said()).toBe("390 × 844");
    layer.select(["a", "b"]);
    expect(said()).toBeUndefined();
    layer.dispose();
  });
});
