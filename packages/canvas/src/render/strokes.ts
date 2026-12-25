import { Container, Sprite, type Texture } from "pixi.js";
import type { Point } from "../geometry/bounds";
import { destroyDrawn, drawnTexture } from "./drawn-texture";

/**
 * Lines of one width on screen. Each is a sprite of one small picture, stretched along it: any
 * number is one draw, and none is cut in triangles again as the camera moves. The picture's clear
 * edges keep a slanted line smooth without a multisampled view.
 */
export class Strokes {
  readonly view = new Container();
  readonly #texture: Texture;
  readonly #dpr: number;
  /** In whole device pixels, so that a straight line has no grey edge. */
  readonly #width: number;
  #used = 0;

  /** `width` is in CSS pixels. */
  constructor(width: number, dpr: number) {
    this.#dpr = dpr;
    this.#width = Math.max(1, Math.round(width * dpr));
    this.#texture = drawnTexture({ w: 1, h: this.#width + 2, density: 1 }, (ink) =>
      ink.fillRect(0, 1, 1, this.#width),
    );
  }

  /** Begins again: what is not drawn until `end()` is hidden. */
  begin(): void {
    this.#used = 0;
  }

  /** From one point of the view to another, its ends squared. */
  draw(from: Point, to: Point, color: number): void {
    const straight = from.x === to.x || from.y === to.y;
    const start = straight ? this.#snap(from) : from;
    const end = straight ? this.#snap(to) : to;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const line = this.#next();
    line.tint = color;
    line.position.set((start.x + end.x) / 2, (start.y + end.y) / 2);
    line.rotation = Math.atan2(end.y - start.y, end.x - start.x);
    line.setSize(length + this.#width / this.#dpr, (this.#width + 2) / this.#dpr);
  }

  end(): void {
    for (let at = this.#used; at < this.view.children.length; at++) {
      const line = this.view.children[at];
      if (line) line.visible = false;
    }
  }

  destroy(): void {
    this.view.destroy({ children: true });
    destroyDrawn(this.#texture);
  }

  #next(): Sprite {
    let line = this.view.children[this.#used++] as Sprite | undefined;
    if (!line) {
      line = new Sprite({ texture: this.#texture, anchor: 0.5 });
      this.view.addChild(line);
    }
    line.visible = true;
    return line;
  }

  /** The middle of a line an odd number of pixels wide is the middle of a pixel. */
  #snap({ x, y }: Point): Point {
    const half = (this.#width % 2) / 2;
    return {
      x: (Math.round(x * this.#dpr) + half) / this.#dpr,
      y: (Math.round(y * this.#dpr) + half) / this.#dpr,
    };
  }
}
