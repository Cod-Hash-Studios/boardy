import { type Bounds, holds } from "../geometry/bounds";
import { type Camera, shownBounds, type ViewSize } from "./camera";

/**
 * How far past the view each layer is laid, in CSS pixels: a pan shorter than it only moves it. No
 * two are alike, so that a pan seldom lays two of them again in one frame.
 */
export const MARGIN = {
  titles: 160,
  interaction: 200,
  frames: 224,
  stills: 256,
  drawings: 320,
} as const;

/** The part of the board a layer was last laid for. */
export class LaidArea {
  readonly #margin: number;
  readonly #scaleOf: (density: number) => number;
  #laid: { bounds: Bounds; scale: number } | null = null;

  /**
   * `scaleOf` says which densities, in device pixels per board pixel, are laid alike: none unless it
   * is given, as what keeps one size.
   */
  constructor(margin: number, scaleOf: (density: number) => number = (density) => density) {
    this.#margin = margin;
    this.#scaleOf = scaleOf;
  }

  /** What it holds changed: the next look lays it again. */
  clear(): void {
    this.#laid = null;
  }

  /** What it was last laid for; `null` before, and once it changed. */
  get bounds(): Bounds | null {
    return this.#laid?.bounds ?? null;
  }

  /** What `scaleOf` said of the density it was last laid at; `null` as `bounds` is. */
  get scale(): number | null {
    return this.#laid?.scale ?? null;
  }

  /** What to lay now, or `null` while what is laid still covers the view. */
  next(camera: Camera, size: ViewSize): Bounds | null {
    const scale = this.#scaleOf(camera.zoom * size.dpr);
    const laid = this.#laid;
    if (laid?.scale === scale && holds(laid.bounds, shownBounds(camera, size))) return null;
    const bounds = shownBounds(camera, size, this.#margin);
    this.#laid = { bounds, scale };
    return bounds;
  }
}
