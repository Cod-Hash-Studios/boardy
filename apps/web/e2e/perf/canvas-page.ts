/**
 * One page of a board, looked at and never written, behind a few moves: `canvas.bench.spec.ts` plays
 * them.
 */
import { BoardScene, wholeOf } from "../../src/modules/boards/canvas/board-scene";
import type {
  PageNode,
  PageSnapshot,
  ScreenPlace,
} from "../../src/modules/boards/engine/page-store";

type Box = [x: number, y: number, w: number, h: number];
/** A page's geometry alone; a frame's and a screen's last number is the frame that holds it, or -1. */
export interface Shape {
  frames: [...Box, parent: number][];
  screens: [...Box, parent: number][];
  objects: [kind: string, ...Box][];
}

export interface Trial {
  /** The zoom that shows the whole page, and the point in its middle. */
  whole: { x: number; y: number; zoom: number };
  /** A screen in the page's midst, by its centre. */
  midst: { x: number; y: number; w: number };
  look: (x: number, y: number, zoom: number) => void;
  /** One more screen, as a read of the page brings it: every object made anew, every address too. */
  arrive: () => void;
  /** Images still on their way. */
  pending: () => number;
}

declare global {
  interface Window {
    __trial?: Trial;
  }
}

const shape: Shape = await (await fetch("/shape.json")).json();
let reads = 0;
const page = () => pageOf(shape, reads++);

const host = document.getElementById("board");
if (!host) throw new Error("no #board");
const first = page();
const size = { width: innerWidth, height: innerHeight, dpr: devicePixelRatio };
const camera = wholeOf(first, size);
const screens = [...first.screens.values()];
const middle = screens[Math.floor(screens.length / 2)] ?? screens[0];
if (!middle) throw new Error("a page with no screen");
const whole = {
  x: camera.x + size.width / 2 / camera.zoom,
  y: camera.y + size.height / 2 / camera.zoom,
  zoom: camera.zoom,
};
const scene = await BoardScene.open(host, {
  page: first,
  camera: null,
  worker: new Worker("/tile.worker.js", { type: "module" }),
});

window.__trial = {
  whole,
  midst: { x: middle.x + middle.w / 2, y: middle.y + Math.min(middle.h / 2, 400), w: middle.w },
  look: (x, y, zoom) =>
    scene.look({ x: x - size.width / 2 / zoom, y: y - size.height / 2 / zoom, zoom }),
  arrive: () => {
    // Beside the last ones that arrived, under the page.
    const index = shape.screens.length - first.screens.size;
    shape.screens.push([whole.x + (index % 25) * 430, whole.y, 390, 844, -1]);
    scene.show(page());
  },
  pending: () => scene.images.pending,
};

function pageOf({ frames, screens, objects }: Shape, read: number): PageSnapshot {
  const nodes = new Map<string, PageNode>();
  for (const [index, [x, y, w, h, parent]] of frames.entries()) {
    const holder = nodes.get(`f${parent}`);
    nodes.set(`f${index}`, {
      id: `f${index}`,
      kind: holder ? "section" : "zone",
      parentId: holder?.id ?? null,
      depth: holder ? holder.depth + 1 : 0,
      name: `Section ${index}`,
      object: null,
      color: null,
      x,
      y,
      w,
      h,
    });
  }
  for (const [index, [kind, x, y, w, h]] of objects.entries()) {
    nodes.set(`o${index}`, {
      id: `o${index}`,
      kind: "object",
      parentId: null,
      depth: 0,
      name: "",
      object: objectOf(kind, w, h),
      color: null,
      x,
      y,
      w,
      h,
    });
  }
  const places = screens.map(([x, y, w, h, parent], index): [string, ScreenPlace] => {
    const id = `s${index}`;
    const picture = (width: number) => `/pictures/${width}/${index % 24}.webp?id=${id}`;
    return [
      id,
      {
        id,
        parentId: parent < 0 ? null : `f${parent}`,
        name: `Screen ${index}`,
        url: `/screens/${id}.html?read=${read}`,
        thumbUrl: picture(192),
        previewUrl: picture(640),
        largeUrl: picture(1280),
        sharpUrl: null,
        version: "1",
        previewVersion: "1",
        byAgent: false,
        x,
        y,
        w,
        h,
      },
    ];
  });
  return { pageId: "trial", revision: read, nodes, screens: new Map(places) };
}

function objectOf(kind: string, w: number, h: number): PageNode["object"] {
  if (kind === "text") {
    const lines = Math.max(1, Math.round(h / 20));
    const line = "a line of a note ".repeat(20).slice(0, Math.max(1, Math.round(w / 8)));
    const text = Array(lines).fill(line).join("\n");
    return { kind: "note", text, size: 16 };
  }
  if (kind === "arrow") {
    const points = [
      { x: 0, y: 0 },
      { x: w, y: h },
    ];
    return { kind: "arrow", points, fromId: null, toId: null, width: 2 };
  }
  return { kind: "shape", shape: "rectangle", fill: "#ffe58f" };
}
