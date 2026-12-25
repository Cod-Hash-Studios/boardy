import {
  type Bounds,
  enclosing,
  middleOf,
  overlaps,
  type Point,
} from "@app/canvas/geometry/bounds";
import { type BoardItem, isLine } from "@app/canvas/model/board-item";
import type { Camera } from "@app/canvas/render/camera";
import type { Editor } from "@app/canvas/tools/editor";
import type { PageSnapshot } from "../engine/page-store";
import { pictureAreaOf } from "./page-area";
import { PageScene } from "./page-scene";
import { cssOf, readTheme, type Theme } from "./theme";

/** The least side of the view on the map, in pixels: a finger and an eye still find it. */
const LEAST_VIEW = 10;
/** Between the map's edge and what it holds, in pixels: the view's own edge stays whole. */
const AIR = 6;
/** What an arrow moves the view by, in parts of it; with Shift, a whole one. */
const STEP = 0.1;
/** How strongly the ink is laid for a screen, for a thing drawn, and for a line. */
const INK = { screen: 0.35, object: 0.2, line: 0.35 } as const;

/** Where the page is on the map: its zero in the map's pixels, and how many of them a unit is. */
export interface Laid {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

/**
 * The whole page in the middle of the map's box, and the view with it wherever it went, or it would
 * be lost.
 */
export function laidIn(
  area: Bounds | null,
  view: Bounds,
  box: { readonly width: number; readonly height: number },
): Laid {
  const extent = (area && enclosing([area, view])) ?? view;
  const scale = Math.min((box.width - 2 * AIR) / extent.w, (box.height - 2 * AIR) / extent.h);
  const middle = middleOf(extent);
  return {
    x: box.width / 2 - middle.x * scale,
    y: box.height / 2 - middle.y * scale,
    scale,
  };
}

export interface MinimapParts {
  /** What is pressed, dragged and given the keyboard. */
  readonly map: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  /** The part of the page in view, laid over it. */
  readonly view: HTMLElement;
  /** How many screens the view holds once a key moved it, for who does not see it. */
  readonly onStep: (screens: number) => void;
}

export interface MinimapOptions extends MinimapParts {
  /** What the board's colours are read on. */
  readonly host: Element;
  readonly editor: Editor;
  readonly items: () => Iterable<BoardItem>;
  readonly page: () => PageSnapshot;
  readonly ranks: () => ReadonlyMap<string, number>;
  /** The person looks elsewhere by themselves. */
  readonly look: (camera: Camera) => void;
}

/** Of one run of the pile, all drawn alike. */
interface Run {
  readonly colour: number;
  readonly alpha: number;
  readonly path: Path2D;
  readonly isLine: boolean;
}

/**
 * The page in small, and the part of it in view, which is grabbed and moved there (BRD-64). The page
 * is drawn again when it changes, or when the view left what the map holds: moving the view alone
 * moves its frame.
 */
export class Minimap {
  readonly #options: MinimapOptions;
  readonly #abort = new AbortController();
  readonly #resized: ResizeObserver;
  #theme: Theme;
  #page: PageSnapshot | null = null;
  /** The box that holds that page. */
  #area: Bounds | null = null;
  /** What its zones and sections are filled with. */
  readonly #scene = new PageScene();
  /** What is drawn of it, made once there is something to draw on. */
  #runs: readonly Run[] | null = null;
  #laid: Laid = { x: 0, y: 0, scale: 1 };
  /** What the canvas was last drawn from. */
  #drawn = "";
  /** Held: where in the view it was grabbed, from its middle. The map stays as it is meanwhile. */
  #held: Point | null = null;

  constructor(options: MinimapOptions) {
    this.#options = options;
    this.#theme = readTheme(options.host);
    const { map } = options;
    const { signal } = this.#abort;
    map.addEventListener("pointerdown", (event) => this.#grab(event), { signal });
    map.addEventListener("pointermove", (event) => this.#drag(event), { signal });
    const letGo = () => {
      this.#held = null;
      delete map.dataset.held;
      this.follow();
    };
    map.addEventListener("lostpointercapture", letGo, { signal });
    map.addEventListener("keydown", (event) => this.#step(event), { signal });
    this.#resized = new ResizeObserver(() => this.follow());
    this.#resized.observe(map);
  }

  close(): void {
    this.#abort.abort();
    this.#resized.disconnect();
  }

  /** The theme changed: the colours are read again. */
  repaint(): void {
    this.#theme = readTheme(this.#options.host);
    this.#page = null;
    this.follow();
  }

  /** The page or the view may have changed. */
  follow(): void {
    const { map, view } = this.#options;
    const box = { width: map.clientWidth, height: map.clientHeight };
    if (box.width === 0) return;
    const page = this.#options.page();
    const seen = this.#seen();
    if (page !== this.#page) {
      this.#page = page;
      this.#area = pictureAreaOf(page);
      this.#runs = null;
      this.#drawn = "";
    }
    if (!this.#held) this.#laid = laidIn(this.#area, seen, box);
    this.#draw(page, box);
    const { x, y, scale } = this.#laid;
    const [w, h] = [Math.max(LEAST_VIEW, seen.w * scale), Math.max(LEAST_VIEW, seen.h * scale)];
    const middle = middleOf(seen);
    view.style.width = `${w}px`;
    view.style.height = `${h}px`;
    view.style.translate = `${middle.x * scale + x - w / 2}px ${middle.y * scale + y - h / 2}px`;
  }

  /** The part of the page in view. */
  #seen(): Bounds {
    const { camera, size } = this.#options.editor;
    return { ...camera, w: size.width / camera.zoom, h: size.height / camera.zoom };
  }

  #pageAt({ clientX, clientY }: PointerEvent): Point {
    const box = this.#options.map.getBoundingClientRect();
    const { x, y, scale } = this.#laid;
    return { x: (clientX - box.left - x) / scale, y: (clientY - box.top - y) / scale };
  }

  #centreOn({ x, y }: Point): void {
    const { zoom } = this.#options.editor.camera;
    const { w, h } = this.#seen();
    this.#options.look({ x: x - w / 2, y: y - h / 2, zoom });
    this.follow();
  }

  /** Grabbed where it is, or brought first where the press landed. */
  #grab(event: PointerEvent): void {
    if (event.button !== 0 || !event.isPrimary) return;
    const { map, view } = this.#options;
    const at = this.#pageAt(event);
    const middle = middleOf(this.#seen());
    const isOn = event.target === view;
    this.#held = isOn ? { x: at.x - middle.x, y: at.y - middle.y } : { x: 0, y: 0 };
    map.dataset.held = "";
    map.setPointerCapture(event.pointerId);
    if (!isOn) this.#centreOn(at);
  }

  #drag(event: PointerEvent): void {
    if (!this.#held) return;
    const at = this.#pageAt(event);
    this.#centreOn({ x: at.x - this.#held.x, y: at.y - this.#held.y });
  }

  #step(event: KeyboardEvent): void {
    const way = WAYS[event.key];
    if (!way || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const seen = this.#seen();
    const by = event.shiftKey ? 1 : STEP;
    const middle = middleOf(seen);
    this.#centreOn({ x: middle.x + way.x * by * seen.w, y: middle.y + way.y * by * seen.h });
    const now = this.#seen();
    const screens = [...this.#options.page().screens.values()];
    this.#options.onStep(screens.filter((screen) => overlaps(now, screen)).length);
  }

  #draw(page: PageSnapshot, { width, height }: { width: number; height: number }): void {
    const { canvas } = this.#options;
    const { x, y, scale } = this.#laid;
    const dpr = window.devicePixelRatio;
    const drawn = [x, y, scale, width, height, dpr].join();
    if (drawn === this.#drawn) return;
    const ink = canvas.getContext("2d");
    if (!ink) return;
    this.#drawn = drawn;
    this.#runs ??= this.#runsOf(page);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    this.#options.view.style.color = cssOf(this.#theme.ink);
    ink.fillStyle = cssOf(this.#theme.look.background);
    ink.fillRect(0, 0, canvas.width, canvas.height);
    ink.setTransform(scale * dpr, 0, 0, scale * dpr, x * dpr, y * dpr);
    // A pixel of the map, whatever the page's size on it.
    ink.lineWidth = 1 / scale;
    for (const { colour, alpha, path, isLine } of this.#runs) {
      ink.globalAlpha = alpha;
      ink.fillStyle = cssOf(colour);
      ink.strokeStyle = cssOf(colour);
      if (isLine) ink.stroke(path);
      else ink.fill(path);
    }
  }

  /** The page's things in their pile's order, bottom first, those alike and in a row as one path. */
  #runsOf(page: PageSnapshot): Run[] {
    const { editor, items } = this.#options;
    const { tints, look } = this.#theme;
    const ranks = this.#options.ranks();
    this.#scene.changesTo(page, ranks, tints, ({ name }) => ({ name, nameEnd: 0 }));
    const runs: Run[] = [];
    const rankOf = ({ id }: BoardItem) => ranks.get(id) ?? 0;
    for (const item of [...items()].sort((a, b) => rankOf(a) - rankOf(b))) {
      const frame = this.#scene.frameOf(item.id);
      const isBare = item.typeName === "object" && item.kind === "shape" && !item.fill;
      const lined = isLine(item) || isBare;
      const kind = item.typeName === "screen" ? "screen" : lined ? "line" : "object";
      const colour = frame ? frame.fill : look.screenTitle;
      const alpha = frame ? 1 : INK[kind];
      let run = runs.at(-1);
      if (run?.colour !== colour || run.alpha !== alpha || run.isLine !== lined) {
        run = { colour, alpha, path: new Path2D(), isLine: lined };
        runs.push(run);
      }
      let from: Point | null = null;
      for (const [start, end] of editor.board.geometry(item).sides()) {
        if (lined || !from) run.path.moveTo(start.x, start.y);
        from = start;
        run.path.lineTo(end.x, end.y);
      }
    }
    return runs;
  }
}

const WAYS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
