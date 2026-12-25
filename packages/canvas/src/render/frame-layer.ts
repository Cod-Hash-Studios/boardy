import { NineSliceSprite, type Texture } from "pixi.js";
import { overlaps } from "../geometry/bounds";
import type { Camera, ViewSize } from "./camera";
import { destroyDrawn, drawnTexture } from "./drawn-texture";
import { LaidArea, MARGIN } from "./laid-area";
import type { Pile } from "./pile";
import type { Frame } from "./scene";
import { sharpLevel } from "./tiles";

/** The corner of the picture, in its own pixels. */
const RADIUS = 16;
/** Texels to one of them: sharp on a 2x screen, and on a 3x one all but. */
const DENSITY = 2;
/** A corner on screen, in CSS pixels at any zoom, and the most of a small one's side it takes. */
const CORNER = { zone: 16, section: 12 };
const MOST = 1 / 5;

/** What a box's corners are rounded by at a zoom, in board pixels. */
export function cornerOf({ kind, w, h }: Pick<Frame, "kind" | "w" | "h">, zoom: number): number {
  return Math.min(CORNER[kind] / zoom, w * MOST, h * MOST);
}

interface Box {
  readonly sprite: NineSliceSprite;
  frame: Frame;
}

/**
 * The tinted boxes. All are one white rounded picture, stretched by its middle and tinted: one
 * texture, so any number of them is one draw, their edges smooth without a multisampled view, which
 * would cost four times its memory.
 */
export class FrameLayer {
  readonly #pile: Pile;
  readonly #box = roundedBox();
  #zoom = 0;
  readonly #boxes = new Map<string, Box>();
  /** Those in view, and past it until the zoom doubles: the others are in no pile. */
  readonly #inView = new Set<Box>();
  readonly #area = new LaidArea(MARGIN.frames, sharpLevel);

  constructor(pile: Pile) {
    this.#pile = pile;
  }

  put(frame: Frame): void {
    let box = this.#boxes.get(frame.id);
    if (box) box.frame = frame;
    else {
      const sprite = new NineSliceSprite({
        texture: this.#box,
        leftWidth: RADIUS,
        rightWidth: RADIUS,
        topHeight: RADIUS,
        bottomHeight: RADIUS,
      });
      box = { sprite, frame };
      this.#boxes.set(frame.id, box);
    }
    box.sprite.position.set(frame.x, frame.y);
    box.sprite.tint = frame.fill;
    const { bounds } = this.#area;
    if (bounds) this.#see(box, overlaps(frame, bounds));
  }

  remove(id: string): void {
    const box = this.#boxes.get(id);
    if (!box) return;
    this.#boxes.delete(id);
    this.#inView.delete(box);
    box.sprite.destroy();
  }

  /** A zoom alone gives the corners another size on the board: a pan costs nothing. */
  place(camera: Camera, size: ViewSize): void {
    const bounds = this.#area.next(camera, size);
    const isZoomed = camera.zoom !== this.#zoom;
    this.#zoom = camera.zoom;
    if (bounds) for (const box of this.#boxes.values()) this.#see(box, overlaps(box.frame, bounds));
    else if (isZoomed) for (const box of this.#inView) this.#size(box);
  }

  #see(box: Box, isInView: boolean): void {
    if (isInView) {
      this.#inView.add(box);
      this.#pile.lay(box.sprite, box.frame.order);
      this.#size(box);
    } else if (this.#inView.delete(box)) box.sprite.removeFromParent();
  }

  #size({ sprite, frame }: Box): void {
    const { w, h } = frame;
    const scale = cornerOf(frame, this.#zoom) / RADIUS;
    sprite.scale.set(scale);
    sprite.width = w / scale;
    sprite.height = h / scale;
  }

  /** After the pile it drew in. */
  destroy(): void {
    for (const { sprite } of this.#boxes.values()) if (!sprite.destroyed) sprite.destroy();
    destroyDrawn(this.#box);
  }
}

function roundedBox(): Texture {
  const side = 2 * RADIUS + 1;
  return drawnTexture({ w: side, h: side, density: DENSITY, scaled: true }, (ink) => {
    ink.beginPath();
    ink.roundRect(0, 0, side, side, RADIUS);
    ink.fill();
  });
}
