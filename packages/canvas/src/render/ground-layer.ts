import { type Texture, TilingSprite } from "pixi.js";
import type { Point } from "../geometry/bounds";
import type { Camera, ViewSize } from "./camera";
import { destroyDrawn, drawnTexture } from "./drawn-texture";

/** What the board's ground wears: nothing, or a mark every step of the board. */
export type Ground = "plain" | "dots" | "grid";

/** In the board's pixels. */
const STEP = 20;
/** The least two marks stand apart in the view, in CSS pixels: closer, every other one is drawn. */
const APART = 16;
const DOT_RADIUS = 1;
const DOT_ALPHA = 0.3;
const LINE_ALPHA = 0.14;

/** How far apart the marks stand in the view at a zoom, in CSS pixels: as light far out as close up. */
export function groundStep(zoom: number): number {
  let step = STEP * zoom;
  while (step < APART) step *= 2;
  return step;
}

/**
 * The dots or the squares under all the board holds. One small picture, repeated by the GPU: a frame
 * costs the same for a hundred marks as for ten thousand. Under the pile, so that the hole of a live
 * page is one in it too.
 */
export class GroundLayer {
  readonly view = new TilingSprite();
  readonly #dpr: number;
  /** By their side in device pixels: a zoom goes through the same few again and again. */
  readonly #tiles = new Map<number, Texture>();
  #ground: Ground = "plain";

  constructor(ink: number, dpr: number) {
    this.#dpr = dpr;
    this.view.visible = false;
    this.setInk(ink);
  }

  setInk(ink: number): void {
    this.view.tint = ink;
  }

  setGround(ground: Ground): void {
    if (ground === this.#ground) return;
    this.#ground = ground;
    this.view.visible = ground !== "plain";
    this.view.alpha = ground === "dots" ? DOT_ALPHA : LINE_ALPHA;
    this.#forget();
  }

  /** `origin` is where the board's own zero stands in the view. */
  place({ zoom }: Camera, { width, height }: ViewSize, origin: Point): void {
    if (!this.view.visible) return;
    const step = groundStep(zoom);
    const side = Math.max(2, Math.round(step * this.#dpr));
    this.view.texture = this.#tileOf(side);
    this.view.setSize(width, height);
    this.view.tileScale.set(step / side);
    // A dot is in its tile's middle, a square's lines on its first sides.
    const shift = this.#ground === "dots" ? step / 2 : 0;
    this.view.tilePosition.set((origin.x - shift) % step, (origin.y - shift) % step);
  }

  destroy(): void {
    this.view.destroy();
    this.#forget();
  }

  #forget(): void {
    for (const tile of this.#tiles.values()) destroyDrawn(tile);
    this.#tiles.clear();
  }

  #tileOf(side: number): Texture {
    const known = this.#tiles.get(side);
    if (known) return known;
    const tile = drawnTexture({ w: side, h: side, density: 1 }, (ink) => {
      if (this.#ground === "dots") {
        ink.beginPath();
        ink.arc(side / 2, side / 2, DOT_RADIUS * this.#dpr, 0, Math.PI * 2);
        ink.fill();
        return;
      }
      const line = Math.max(1, Math.round(this.#dpr));
      ink.fillRect(0, 0, side, line);
      ink.fillRect(0, line, line, side - line);
    });
    this.#tiles.set(side, tile);
    return tile;
  }
}
