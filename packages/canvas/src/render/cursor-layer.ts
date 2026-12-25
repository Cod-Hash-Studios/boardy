import { Container, NineSliceSprite, Sprite, type Texture } from "pixi.js";
import type { Bounds } from "../geometry/bounds";
import { destroyDrawn, drawnTexture } from "./drawn-texture";
import type { Peer } from "./interaction";
import { FONT_SIZE, type Lettering, type Words } from "./lettering";
import { TitleCut } from "./title-cut";

/** In CSS pixels, as all that follows. */
const ARROW = 18;
const ARROW_EDGE = 1.5;
const RADIUS = 6;
const LABEL = { x: 13, y: 17, h: 22, inset: 7, room: 160 };

interface Cursor {
  readonly view: Container;
  readonly arrow: Sprite;
  readonly pill: NineSliceSprite;
  cut: TitleCut;
  words: Words | undefined;
}

/** The others' cursors, each with its name, one size at any zoom. */
export class CursorLayer {
  readonly view = new Container();
  readonly #lettering: Lettering;
  readonly #edge: Texture;
  readonly #arrow: Texture;
  readonly #pill: Texture;
  readonly #cursors = new Map<string, Cursor>();

  constructor(lettering: Lettering, dpr: number) {
    this.#lettering = lettering;
    const size = { w: ARROW, h: ARROW, density: dpr };
    this.#edge = drawnTexture(size, (ink) => {
      traceArrow(ink);
      ink.lineWidth = 2 * ARROW_EDGE;
      ink.lineJoin = "round";
      ink.stroke();
    });
    this.#arrow = drawnTexture(size, (ink) => {
      traceArrow(ink);
      ink.fill();
    });
    const side = 2 * RADIUS + 1;
    this.#pill = drawnTexture({ w: side, h: side, density: dpr }, (ink) => {
      ink.beginPath();
      ink.roundRect(0, 0, side, side, RADIUS);
      ink.fill();
    });
  }

  place(peers: readonly Peer[], zoom: number, seen: Bounds, ink: number): void {
    const shown = new Set<string>();
    for (const peer of peers) {
      const at = peer.cursor;
      if (!at || at.x < seen.x || at.x > seen.x + seen.w) continue;
      if (at.y < seen.y || at.y > seen.y + seen.h) continue;
      shown.add(peer.id);
      this.#cursorOf(peer, ink).view.position.set(at.x * zoom, at.y * zoom);
    }
    for (const [id, cursor] of this.#cursors) if (!shown.has(id)) this.#remove(id, cursor);
  }

  /** Before its lettering. */
  destroy(): void {
    for (const [id, cursor] of this.#cursors) this.#remove(id, cursor);
    this.view.destroy();
    for (const texture of [this.#edge, this.#arrow, this.#pill]) destroyDrawn(texture);
  }

  #cursorOf({ id, name, color }: Peer, ink: number): Cursor {
    const cursor = this.#cursors.get(id) ?? this.#make(name);
    this.#cursors.set(id, cursor);
    if (cursor.cut.name !== name) cursor.cut = new TitleCut(name, this.#lettering.measure);
    const { text, width } = cursor.cut.fit(LABEL.room);
    cursor.arrow.tint = color;
    cursor.pill.tint = color;
    cursor.pill.visible = text !== "";
    cursor.pill.width = Math.ceil(width) + 2 * LABEL.inset;
    const words = this.#lettering.write(text, ink, cursor.words);
    if (words.parent !== cursor.view) cursor.view.addChild(words);
    words.position.set(LABEL.x + LABEL.inset, LABEL.y + (LABEL.h - FONT_SIZE) / 2 - 1);
    cursor.words = words;
    return cursor;
  }

  #make(name: string): Cursor {
    const arrow = new Sprite(this.#arrow);
    const pill = new NineSliceSprite({
      texture: this.#pill,
      leftWidth: RADIUS,
      rightWidth: RADIUS,
      topHeight: RADIUS,
      bottomHeight: RADIUS,
    });
    pill.position.set(LABEL.x, LABEL.y);
    pill.height = LABEL.h;
    const view = new Container();
    view.addChild(new Sprite(this.#edge), arrow, pill);
    this.view.addChild(view);
    return {
      view,
      arrow,
      pill,
      cut: new TitleCut(name, this.#lettering.measure),
      words: undefined,
    };
  }

  #remove(id: string, { view, words }: Cursor): void {
    if (words) this.#lettering.drop(words);
    view.destroy({ children: true });
    this.#cursors.delete(id);
  }
}

/** Its tip on the point it shows, but for the room its edge takes. */
function traceArrow(ink: CanvasRenderingContext2D): void {
  ink.beginPath();
  ink.moveTo(ARROW_EDGE, ARROW_EDGE);
  ink.lineTo(15.5, 8.5);
  ink.lineTo(9.5, 10.2);
  ink.lineTo(6.6, 15.8);
  ink.closePath();
}
