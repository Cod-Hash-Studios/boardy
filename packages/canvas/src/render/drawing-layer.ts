import { Container, Mesh } from "pixi.js";
import { type Bounds, overlaps, type Point } from "../geometry/bounds";
import { SpatialIndex } from "../geometry/spatial-index";
import type { Camera, ViewSize } from "./camera";
import { boundsOf, cutOf, isAlike } from "./drawing-cut";
import { gapOf, linkAt, type Written, writtenOf } from "./drawing-words";
import { LaidArea, MARGIN } from "./laid-area";
import type { Pile } from "./pile";
import { Ruler } from "./ruler";
import type { Drawing, Faces } from "./scene";
import type { Shade } from "./shade";
import type { StillLayer } from "./still-layer";
import { sharpLevel } from "./tiles";

/** What a frame gives to cutting drawings, in milliseconds: the others wait for the next one. */
const CUT_MS = 2;
/** How far over its object its words are in the pile, whose places are whole numbers. */
const WORDS = 0.5;

interface Laid {
  drawing: Drawing;
  bounds: Bounds;
  /** What is drawn of it while in view, once cut. */
  view: Container | null;
  /** The level it was cut for; `null` once its look changed. */
  cutAt: number | null;
  /** `undefined` until its words are laid as they now are; `version` says what they are. */
  words: (Written & { readonly version: string }) | null | undefined;
}

/**
 * The shapes, the arrows and the strokes, each a few triangles in the board's own pixels, and what
 * hands the images and the words, as tiles, to the stills. A pan and a zoom move the triangles with
 * the board; they are cut again when the zoom doubles, for what is in view alone and a part of it
 * each frame.
 */
export class DrawingLayer {
  readonly #pile: Pile;
  readonly #stills: StillLayer;
  readonly #shade: Shade;
  readonly #faces: Faces;
  readonly #onNeedsFrame: () => void;
  readonly #laid = new Map<string, Laid>();
  readonly #index = new SpatialIndex();
  readonly #inView = new Set<Laid>();
  readonly #waiting = new Set<Laid>();
  readonly #ruler: Ruler;
  /** Whose words are written over the board by who types them, and not drawn here. */
  #typed: string | null = null;
  readonly #area = new LaidArea(MARGIN.drawings, sharpLevel);
  #closed = false;

  constructor(options: {
    pile: Pile;
    stills: StillLayer;
    shade: Shade;
    faces: Faces;
    onNeedsFrame: () => void;
  }) {
    this.#pile = options.pile;
    this.#stills = options.stills;
    this.#shade = options.shade;
    this.#faces = options.faces;
    this.#onNeedsFrame = options.onNeedsFrame;
    this.#ruler = new Ruler(options.faces, () => this.#measureAgain());
  }

  put(drawing: Drawing): void {
    const { object, order, ink } = drawing;
    let laid = this.#laid.get(object.id);
    if (!laid) {
      laid = { drawing, bounds: boundsOf(drawing), view: null, cutAt: null, words: undefined };
      this.#laid.set(object.id, laid);
    } else if (isAlike(laid.drawing, drawing)) {
      const { x, y } = laid.drawing.object;
      const [dx, dy] = [object.x - x, object.y - y];
      const isStill = dx === 0 && dy === 0 && order === laid.drawing.order;
      laid.drawing = drawing;
      laid.bounds = { ...laid.bounds, x: laid.bounds.x + dx, y: laid.bounds.y + dy };
      if (laid.words && !isStill) {
        laid.words = { ...laid.words, x: laid.words.x + dx, y: laid.words.y + dy };
        this.#write(laid);
      }
    } else {
      laid.drawing = drawing;
      laid.bounds = boundsOf(drawing);
      laid.cutAt = null;
      laid.words = undefined;
    }
    this.#index.put([[object.id, laid.bounds]]);
    if (laid.view) {
      laid.view.position.set(object.x, object.y);
      this.#pile.lay(laid.view, order);
      paint(laid.view, ink);
    }
    if (object.kind === "image") {
      const { id, x, y, w, h, fileKey: version, angle } = object;
      const pictures = drawing.pictures ?? [];
      const still = { id, version, x, y, w, h, angle, order, pictures };
      this.#stills.put(still, true);
    }
    const { bounds } = this.#area;
    if (bounds) this.#see(laid, overlaps(laid.bounds, bounds));
  }

  remove(id: string): void {
    const laid = this.#laid.get(id);
    if (!laid) return;
    this.#see(laid, false);
    this.#laid.delete(id);
    this.#index.remove([id]);
    this.#stills.remove(id);
    this.#stills.remove(wordsOf(id));
  }

  setTyped(id: string | null): void {
    const were = [this.#typed, id];
    this.#typed = id;
    for (const one of were) {
      const laid = one === null ? undefined : this.#laid.get(one);
      if (laid?.words) this.#write(laid);
    }
  }

  /** Whether the words an object now says are there to be seen, or it has none in view. */
  isWritten(id: string): boolean {
    const laid = this.#laid.get(id);
    if (!laid || !this.#inView.has(laid) || laid.words === null) return true;
    return laid.words !== undefined && this.#stills.isShown(wordsOf(id));
  }

  /** The address the words of an object lead to at a point of the board. */
  linkAt(id: string, point: Point): string | null {
    const words = this.#laid.get(id)?.words;
    return words ? linkAt(words, point) : null;
  }

  /** Before the stills are placed: what comes in view hands them its words. */
  place(camera: Camera, size: ViewSize): void {
    const bounds = this.#area.next(camera, size);
    if (bounds) {
      const now = new Set<Laid>();
      for (const id of this.#index.search(bounds)) {
        const laid = this.#laid.get(id);
        if (laid) now.add(laid);
      }
      for (const laid of [...this.#inView]) if (!now.has(laid)) this.#see(laid, false);
      // As the pile has them: a frame's worth of cutting then changes one or two of its parts.
      const rising = [...now].sort((a, b) => a.drawing.order - b.drawing.order);
      for (const laid of rising) this.#see(laid, true);
    }
    const level = sharpLevel(camera.zoom * size.dpr);
    const until = performance.now() + CUT_MS;
    for (const laid of this.#waiting) {
      this.#waiting.delete(laid);
      this.#lay(laid, level);
      if (performance.now() > until) break;
    }
    if (this.#waiting.size > 0) this.#onNeedsFrame();
  }

  /** Before the pile its views are in. */
  destroy(): void {
    this.#closed = true;
    for (const laid of this.#inView) clear(laid);
  }

  #see(laid: Laid, isInView: boolean): void {
    if (!isInView) {
      this.#inView.delete(laid);
      this.#waiting.delete(laid);
      clear(laid);
      // Changed as it left: nothing would write its words again where it now is.
      if (laid.words === undefined) this.#stills.remove(wordsOf(laid.drawing.object.id));
      return;
    }
    this.#inView.add(laid);
    if (laid.cutAt !== this.#area.scale || laid.words === undefined) this.#waiting.add(laid);
  }

  #lay(laid: Laid, level: number): void {
    const { drawing } = laid;
    const { object, order, ink } = drawing;
    if (laid.words === undefined) {
      const words = writtenOf(drawing, this.#faces, this.#ruler.measure);
      laid.words = words && { ...words, version: JSON.stringify(words.writing) };
      this.#write(laid);
    }
    laid.cutAt = level;
    if (object.kind === "note" || object.kind === "image") return;
    // Between the two densities the level stands for, the edges stay about a pixel wide.
    const density = 2 ** (level - 0.5);
    const isLabelled = object.kind === "arrow" && laid.words;
    const { inside, line } = cutOf(drawing, density, isLabelled ? gapOf(isLabelled) : null);
    clear(laid, level);
    const view = new Container({ x: object.x, y: object.y });
    if (inside && object.kind === "shape" && object.fill) {
      view.addChild(this.#shade.fill(inside, Number.parseInt(object.fill.slice(1), 16)));
    }
    const drawn = this.#shade.fill(line, ink);
    drawn.label = LINE;
    view.addChild(drawn);
    this.#pile.lay(view, order);
    laid.view = view;
  }

  #write({ drawing: { object, order }, words }: Laid): void {
    const id = wordsOf(object.id);
    if (!words || object.id === this.#typed) {
      this.#stills.remove(id);
      return;
    }
    this.#stills.put({ ...words, id, pictures: [], order: order + WORDS }, true);
  }

  /** A face is there at last: its words, measured as the one that stood in for it, are laid again. */
  #measureAgain(): void {
    if (this.#closed) return;
    for (const laid of this.#laid.values()) if (laid.words !== null) laid.words = undefined;
    for (const laid of this.#inView) {
      laid.cutAt = null;
      this.#see(laid, true);
    }
    this.#onNeedsFrame();
  }
}

const LINE = "line";
const wordsOf = (id: string) => `${id}:words`;

function paint(view: Container, ink: number): void {
  const line = view.getChildByLabel(LINE);
  if (line) line.tint = ink;
}

function clear(laid: Laid, cutAt: number | null = null): void {
  laid.cutAt = cutAt;
  if (!laid.view) return;
  for (const part of laid.view.children) if (part instanceof Mesh) part.geometry.destroy(true);
  laid.view.destroy({ children: true });
  laid.view = null;
}
