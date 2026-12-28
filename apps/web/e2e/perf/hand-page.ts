/**
 * A page of the size a team fills, under a person's hand: 700 screens, 660
 * sections and 1,000 drawings, the arrows among them held to what they name. It is read as the API
 * answers it and moved by the events a browser gives; `canvas.bench.spec.ts` plays it.
 */
import type { BoardNodeDTO, BoardObject, PageDTO } from "@app/types/modules/boards/dto";
import { ApiPageStore } from "../../src/modules/boards/api-page-store";
import { wholeOf } from "../../src/modules/boards/canvas/board-scene";
import { EditingBoard } from "../../src/modules/boards/canvas/editing-board";
import type { Rect } from "../../src/modules/boards/engine/changes";
import { placeholderPage } from "../../src/modules/boards/engine/placeholder-page";

export interface HandTrial {
  /** Selects one and all that is drawn on it, in view, for `drag`; answers how many things move. */
  readonly hold: (held: Held) => number;
  readonly gestures: Readonly<Record<HandGesture, (part: number) => void>>;
  readonly letGo: () => void;
  /** One more screen, as a read of the page brings it: every object and every address made anew. */
  readonly arrive: () => void;
  /** The script's time in each frame since `clear`, the hand's own events with it. */
  readonly frames: number[];
}
export type HandGesture = "pan" | "zoom" | "drag";
export type Held = "section" | "zone";

declare global {
  interface Window {
    __hand?: HandTrial;
  }
}

const frames: number[] = [];
let spent = 0;
/** What the hand did before the frame to come, which draws it. */
let ahead = 0;
let at = -1;
const ask = window.requestAnimationFrame.bind(window);
/** All that runs in one frame is one figure. */
window.requestAnimationFrame = (run) =>
  ask((time) => {
    if (time !== at) {
      if (at >= 0) frames.push(spent);
      at = time;
      spent = ahead;
      ahead = 0;
    }
    const start = performance.now();
    run(time);
    spent += performance.now() - start;
  });

const counted =
  <T extends unknown[]>(run: (...of: T) => void) =>
  (...of: T) => {
    const start = performance.now();
    run(...of);
    ahead += performance.now() - start;
  };

const made = placeholderPage({ screens: 700, sections: 660 });
const screens = [...made.screens.values()];
const sections = [...made.nodes.values()];
const stamp = "2026-12-01T00:00:00.000Z";
const held = <T>(list: readonly T[], index: number) => list[index % list.length] as T;

function drawingOf(index: number): Omit<BoardNodeDTO, "revision"> {
  const on = held(screens, index * 7);
  const place = { x: on.x + on.w + 12, y: on.y + ((index * 53) % 700), w: 180, h: 96 };
  const node = (object: BoardObject, where = place) => ({
    id: `d${index}`,
    kind: "object" as const,
    // Half are in no section, as every drawing once was.
    parentId: index % 2 ? null : on.parentId,
    depth: 0,
    name: "",
    object,
    color: null,
    ...where,
  });
  if (index % 10 < 4) {
    const [from, to] =
      index % 10 < 2
        ? [on, held(screens, index * 7 + 1)]
        : index % 10 === 2
          ? [held(sections, index), held(sections, index + 9)]
          : [on, held(sections, index * 3)];
    const ends = [from, to].map((one) => ({ x: one.x + one.w / 2, y: one.y + one.h / 2 }));
    const x = Math.min(...ends.map((end) => end.x));
    const y = Math.min(...ends.map((end) => end.y));
    const size = {
      w: Math.max(...ends.map((end) => end.x)) - x,
      h: Math.max(...ends.map((end) => end.y)) - y,
    };
    return node(
      {
        kind: "arrow",
        points: ends.map((end) => ({ x: end.x - x, y: end.y - y })),
        fromId: from.id,
        toId: to.id,
      },
      { x, y, ...size },
    );
  }
  if (index % 10 < 7)
    return node({
      kind: "shape",
      shape: held(["rectangle", "ellipse", "diamond"] as const, index),
      fill: "#ffe58f",
      ...(index % 2 ? { text: "To check with the client" } : {}),
    });
  if (index % 10 < 9)
    return node({ kind: "note", text: `A note of the review, number ${index}`, size: 28 });
  const points = Array.from({ length: 60 }, (_, step) => ({
    x: step * 3,
    y: 48 + 40 * Math.sin(step / 6),
  }));
  return node({ kind: "draw", points, width: 4 });
}

const nodes: Omit<BoardNodeDTO, "revision">[] = [
  ...sections.map(({ id, kind, parentId, depth, name, x, y, w, h }) => ({
    ...{ id, kind, parentId, depth, name, x, y, w, h },
    object: null,
    color: null,
  })),
  ...Array.from({ length: 1000 }, (_, index) => drawingOf(index)),
];

let reads = 0;
let arrived = 0;
/** As `GET /api/v1/pages/{id}` answers it, whole each time. */
function read(): PageDTO {
  const revision = ++reads;
  const all = [
    ...screens,
    ...Array.from({ length: arrived }, (_, index) => ({
      ...held(screens, 0),
      ...{ id: `new${index}`, name: `Arrived ${index}`, parentId: null },
      ...{ x: -900 - index * 430, y: -1200 },
    })),
  ];
  return {
    id: "trial",
    boardId: "board",
    name: "Page 1",
    position: 0,
    far: null,
    revision,
    nodes: nodes.map((node) => ({
      ...structuredClone(node),
      revision,
    })),
    screens: all.map(({ id, name, parentId, x, y, w, h }, index) => {
      const picture = (width: number) =>
        `/pictures/${width}/${index % 24}.webp?id=${id}&read=${revision}`;
      return {
        ...{ id, parentId, x, y, w, h, frameH: h, title: name, path: `${id}.html` },
        url: `/screens/${id}.html?read=${revision}`,
        thumbUrl: picture(192),
        imageUrl: picture(640),
        largeUrl: picture(1280),
        sharpUrl: null,
        ...{
          far: null,
          stillUrl: null,
          clipUrl: null,
          drawnWarnings: [],
          faults: [],
          imageW: w,
          imageAt: stamp,
        },
        ...{ writtenAt: stamp, version: 1, writtenByAgent: false, revision: 1 },
      };
    }),
  };
}

/** Where a section alone is under the pointer, as far as can be from its sides and what is in it. */
function bareIn({ id, x, y, w, h }: Rect & { id: string }): { x: number; y: number } {
  const others = [...nodes, ...screens].filter(
    (one) =>
      one.id !== id &&
      one.x < x + w &&
      one.x + one.w > x &&
      one.y < y + h &&
      one.y + one.h > y &&
      // What holds the section is all around, and an arrow is under a pointer on its line alone.
      !(one.x <= x && one.x + one.w >= x + w) &&
      !("object" in one && one.object?.kind === "arrow"),
  );
  const STEPS = 60;
  let [best, room] = [{ x, y }, 0];
  for (let step = 1; step < STEPS ** 2; step++) {
    const at = {
      x: x + (w * (step % STEPS)) / STEPS,
      y: y + (h * Math.floor(step / STEPS)) / STEPS,
    };
    const sides = [at.x - x, x + w - at.x, at.y - y, y + h - at.y];
    const away = others.map((one) =>
      Math.max(one.x - at.x, at.x - one.x - one.w, one.y - at.y, at.y - one.y - one.h),
    );
    const clear = Math.min(...sides, ...away);
    if (clear > room) [best, room] = [at, clear];
  }
  return best;
}

const host = document.getElementById("board");
if (!host) throw new Error("no #board");
host.tabIndex = 0;
const store = new ApiPageStore(read(), () => {});
const size = { width: innerWidth, height: innerHeight, dpr: devicePixelRatio };
const whole = wholeOf(store.read(), size);
let selected: readonly string[] = [];
const board = await EditingBoard.open(host, {
  boardId: "",
  store,
  camera: whole,
  worker: new Worker("/tile.worker.js", { type: "module" }),
  tool: "select",
  readOnly: false,
  names: { zone: "Zone", section: "Section" },
  visitorName: "Visitor",
  live: {},
  video: {
    ...{ play: "Play", pause: "Pause", soundOn: "Sound on", soundOff: "Sound off" },
    ...{ seek: "Seek", volume: "Volume", fullscreen: "Full screen" },
  },
  wordsLabel: "Words",
  nameLabels: { zone: "Zone", section: "Section" },
  onCamera: () => {},
  onSelection: (ids) => {
    selected = ids;
  },
  onTool: () => {},
  onRefusal: () => {},
  onFiles: () => {},
  onSent: () => {},
  onCut: () => {},
  onImagesRemoved: () => {},
  onRemovalEnded: () => {},
  onArrived: () => {},
  onAgentAway: () => {},
  onRenameScreen: () => {},
  onWords: () => {},
  onWordsSetApart: () => {},
  onNoGpu: () => {},
  onFailed: (error) => {
    throw error;
  },
});
let view = whole;
board.onView(({ x, y, zoom }) => {
  view = { x: -x, y: -y, zoom };
});

const middle = { clientX: size.width / 2, clientY: size.height / 2 };
const wheel = (init: WheelEventInit) =>
  host.dispatchEvent(
    new WheelEvent("wheel", { ...middle, ...init, bubbles: true, cancelable: true }),
  );
const pointer = (type: string, clientX: number, clientY: number) =>
  host.dispatchEvent(
    new PointerEvent(type, {
      ...{ clientX, clientY, bubbles: true, cancelable: true },
      ...{ pointerId: 1, isPrimary: true, pointerType: "mouse" },
      ...{ button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1 },
    }),
  );
/** Where the last frame left a gesture: a wheel says only by how much. */
let last = { x: 0, y: 0, zoom: 1 };
const by = (to: Partial<typeof last>) => {
  const { x = 0, y = 0, zoom = 1 } = to;
  const was = last;
  last = { x, y, zoom };
  return { x: x - was.x, y: y - was.y, zoom: zoom / was.zoom };
};
/** Where the one held is alone under the pointer, away from the corners it is resized by. */
let bare = { x: 0, y: 0, id: "" };
let grip = { x: 0, y: 0 };

window.__hand = {
  frames,
  hold: (what) => {
    // The page's first zone, and the first section in it.
    const one = held(sections, what === "zone" ? 0 : 1);
    bare = { ...bareIn(one), id: one.id };
    const isOnIt = ({ x, y }: Rect) =>
      x >= one.x && y >= one.y && x < one.x + one.w && y < one.y + one.h;
    const drawn = nodes.filter((node) => node.kind === "object" && isOnIt(node));
    board.show(new Set([one.id, ...drawn.map(({ id }) => id)]));
    // An arrow on it may reach across the page: it alone says where to look.
    board.fit(new Set([one.id]));
    return drawn.length + [...sections, ...screens].filter(isOnIt).length;
  },
  gestures: {
    pan: counted((part) => {
      const turn = part * 2 * Math.PI;
      const step = by({ x: 400 * Math.sin(turn), y: 250 * Math.sin(2 * turn) });
      wheel({ deltaX: step.x, deltaY: step.y });
    }),
    // From the whole page to one screen at its size, and back.
    zoom: counted((part) => {
      const step = by({ zoom: (0.8 / whole.zoom) ** (1 - Math.abs(2 * part - 1)) });
      wheel({ deltaY: -100 * Math.log(step.zoom), ctrlKey: true });
    }),
    drag: counted((part) => {
      if (part === 0) {
        const { x, y, zoom } = view;
        grip = { x: (bare.x - x) * zoom, y: (bare.y - y) * zoom };
        pointer("pointermove", grip.x, grip.y);
        pointer("pointerdown", grip.x, grip.y);
      }
      const turn = part * 2 * Math.PI;
      if (!selected.includes(bare.id)) throw new Error("the press took something else");
      pointer("pointermove", grip.x + 120 * Math.sin(turn), grip.y - 80 * Math.sin(2 * turn));
    }),
  },
  letGo: () => {
    pointer("pointerup", grip.x, grip.y);
    last = { x: 0, y: 0, zoom: 1 };
  },
  arrive: counted(() => {
    arrived++;
    store.receive(read());
  }),
};
