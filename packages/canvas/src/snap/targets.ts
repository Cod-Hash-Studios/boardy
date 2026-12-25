import { type Bounds, meets, overlaps } from "../geometry/bounds";
import { isLine } from "../model/board-item";
import { type Camera, shownBounds } from "../render/camera";
import type { Editor } from "../tools/editor";

/** Under this on the display, in CSS pixels, a thing is too small to line up with by eye. */
const SMALLEST = 8;
const NOWHERE: Bounds = { x: 0, y: 0, w: 0, h: 0 };

interface Target {
  readonly bounds: Bounds;
  readonly holder: Bounds | null;
}

/** What a box in hand may line up with, in the part of the board in sight. */
export class Targets {
  readonly #editor: Editor;
  readonly #held: ReadonlySet<string>;
  /** In CSS pixels. */
  readonly #pull: number;
  #camera: Camera | null = null;
  #size: Editor["size"] | null = null;
  #age = 0;
  #view: Bounds = NOWHERE;
  #seen: readonly Target[] = [];

  constructor(editor: Editor, held: ReadonlySet<string>, pull: number) {
    this.#editor = editor;
    this.#held = held;
    this.#pull = pull;
  }

  get view(): Bounds {
    return this.#view;
  }

  /** How far a line pulls, in board pixels. */
  get reach(): number {
    return this.#pull / this.#editor.camera.zoom;
  }

  /** As the board now is: read again only once the view, or what is not in hand, changed. */
  look(): this {
    const { board, camera, size } = this.#editor;
    const age = board.ageOf(this.#held);
    if (camera === this.#camera && size === this.#size && age === this.#age) return this;
    this.#camera = camera;
    this.#size = size;
    this.#age = age;
    this.#view = shownBounds(camera, { ...size, dpr: 1 });
    this.#seen = this.#read(SMALLEST / camera.zoom);
    return this;
  }

  /**
   * The boxes in sight that meet a zone. What a section holds counts only for a `box` over that
   * section: from outside, one lines up with the section, or a dense board would pull from everywhere.
   */
  near(zone: Bounds, box: Bounds): Bounds[] {
    const found: Bounds[] = [];
    for (const { bounds, holder } of this.#seen) {
      if (meets(bounds, zone) && (!holder || overlaps(holder, box))) found.push(bounds);
    }
    return found;
  }

  #read(smallest: number): Target[] {
    const { board } = this.#editor;
    const seen: Target[] = [];
    for (const item of board.near(this.#view, this.#held)) {
      // Turned any way, a box is no longer than its two sides: most are told too small by that alone.
      if (item.w + item.h < smallest || isLine(item)) continue;
      const { bounds } = board.geometry(item);
      if (Math.max(bounds.w, bounds.h) < smallest) continue;
      const holder = item.parentId === null ? null : (board.get(item.parentId) ?? null);
      seen.push({ bounds, holder });
    }
    return seen;
  }
}
