import { Container } from "pixi.js";

/** A part that holds more is split in two. */
const MOST = 256;

/** A run of the pile, from an order on, up to where the next one begins. */
interface Part {
  readonly from: number;
  readonly view: Container;
}

/**
 * What is drawn in the board's own pixels, each thing at its order over those before it. It is drawn
 * by parts, each a list PixiJS makes and packs apart: a thing that comes, goes or is cut again has
 * its own part made again, never the whole board.
 */
export class Pile {
  readonly view = new Container({ isRenderGroup: true });
  /** By rising order; the first takes all that is under the second. */
  readonly #parts: Part[] = [];

  constructor() {
    this.#add(0, Number.NEGATIVE_INFINITY);
  }

  /** Puts a view at its order, or moves it there. */
  lay(view: Container, order: number): void {
    const part = this.#partOf(order);
    if (!part) return;
    view.zIndex = order;
    if (view.parent !== part.view) part.view.addChild(view);
    if (part.view.children.length > MOST) this.#split(part);
  }

  /** What is laid in it goes with it. */
  destroy(): void {
    this.view.destroy({ children: true });
  }

  #partOf(order: number): Part | undefined {
    let [low, high] = [0, this.#parts.length - 1];
    while (low < high) {
      const at = Math.ceil((low + high) / 2);
      if ((this.#parts[at]?.from ?? 0) <= order) low = at;
      else high = at - 1;
    }
    return this.#parts[low];
  }

  #split(part: Part): void {
    const views = [...part.view.children].sort((a, b) => a.zIndex - b.zIndex);
    const from = views[views.length >> 1]?.zIndex ?? 0;
    // All at one order: nothing says which goes over.
    if (from === views[0]?.zIndex) return;
    const next = this.#add(this.#parts.indexOf(part) + 1, from);
    next.view.addChild(...views.filter(({ zIndex }) => zIndex >= from));
  }

  #add(at: number, from: number): Part {
    const part = { from, view: new Container({ isRenderGroup: true, sortableChildren: true }) };
    this.#parts.splice(at, 0, part);
    this.view.addChildAt(part.view, at);
    return part;
  }
}
