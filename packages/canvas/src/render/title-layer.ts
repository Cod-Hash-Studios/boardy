import { Container, NineSliceSprite, type Texture } from "pixi.js";
import { type Bounds, overlaps } from "../geometry/bounds";
import { SpatialIndex } from "../geometry/spatial-index";
import type { Camera, ViewSize } from "./camera";
import { destroyDrawn, drawnTexture } from "./drawn-texture";
import { LaidArea, MARGIN } from "./laid-area";
import { FONT_SIZE, type Lettering, type Words } from "./lettering";
import type { Frame, Look } from "./scene";
import { TitleCut } from "./title-cut";
import { type TitlePlace, TitlePlaces } from "./title-places";

/** Between a title's foot and its box, in CSS pixels. */
const GAP = 6;
/** What a title takes, its descenders with it, in CSS pixels. */
const HEIGHT = FONT_SIZE + 3;
/** A box narrower than this on screen, in CSS pixels, wears no title. */
const MIN_ROOM = 44;

/** What a zone's or a section's name stands on, in CSS pixels. */
const PILL = { h: 24, radius: 7, padding: 9 };
/** Where the letters begin in it, from its top. */
const PILL_LETTERS = 5;
/** Inside its section, from the corner; above it, or above a zone, how far from the top edge. */
const INSET = 8;
const ABOVE = { zone: 30, section: 28 };
/** The band a section keeps for its name holds it from this height on. */
const BAND = 40;
/** What is left between two of them. */
const APART = { x: 4, y: 2 };
/** How far the name of a narrow one may run past its edge. */
const FREE = 220;

type Inks = Pick<Look, "screenTitle">;

interface Title {
  box: Bounds;
  cut: TitleCut;
  /** What stands at the end of its line, in CSS pixels. */
  end: number;
  /** `null` for a screen, named once every zone and section is. */
  frame: Frame | null;
  words: Words | null;
  pill: NineSliceSprite | null;
  /** In the layer, while it is shown. */
  place: TitlePlace | null;
}

/**
 * The names of the boxes, a zone's and a section's on a pill of its colour, one size at any zoom. They live outside the zoomed board, in a layer
 * only ever moved by whole device pixels, so the glyphs, drawn at the screen's own density, stay
 * sharp. A pan moves the layer alone; a zoom places again the titles in view, a few hundred at most.
 */
export class TitleLayer {
  readonly view = new Container({ isRenderGroup: true });
  readonly #pills = new Container();
  readonly #letters = new Container();
  readonly #pill: Texture;
  readonly #lettering: Lettering;
  readonly #titles = new Map<string, Title>();
  /** The frames by rising order, then the screens; `null` once one came, left or changed its own. */
  #ranked: [id: string, title: Title][] | null = null;
  readonly #screens = new SpatialIndex();
  readonly #dpr: number;
  #inks: Inks;
  readonly #area = new LaidArea(MARGIN.titles);
  #places = new TitlePlaces();

  constructor(lettering: Lettering, inks: Inks, dpr: number) {
    this.#lettering = lettering;
    this.#inks = inks;
    this.#dpr = dpr;
    this.#pill = roundedPill(dpr);
    this.view.addChild(this.#pills, this.#letters);
  }

  /** `end` is what stands at the end of its line, in CSS pixels: the name stops short of it. */
  put(id: string, box: Bounds, name: string, frame: Frame | null, end = 0): void {
    this.#area.clear();
    if (frame === null) this.#screens.put([[id, box]]);
    const known = this.#titles.get(id);
    if (known?.frame?.order !== frame?.order || !known) this.#ranked = null;
    if (!known) {
      const cut = new TitleCut(name, this.#lettering.measure);
      this.#titles.set(id, { box, cut, end, frame, words: null, pill: null, place: null });
      return;
    }
    known.box = box;
    known.end = end;
    known.frame = frame;
    if (known.cut.name !== name) known.cut = new TitleCut(name, this.#lettering.measure);
  }

  remove(id: string): void {
    const title = this.#titles.get(id);
    if (!title) return;
    this.#hide(title);
    this.#titles.delete(id);
    this.#screens.remove([id]);
    this.#ranked = null;
    // One it was in the way of may have its place.
    this.#area.clear();
  }

  setInks(inks: Inks): void {
    this.#inks = inks;
    for (const title of this.#titles.values())
      if (title.words) this.#lettering.paint(title.words, this.#inkOf(title));
  }

  /** Whose name is at a point of the view. */
  nameAt({ x, y }: { readonly x: number; readonly y: number }): string | null {
    return this.#places.at({ x: x - this.view.x, y: y - this.view.y });
  }

  /** Where a name is written in the view; `null` for one that is not. */
  placeOf(id: string): Bounds | null {
    const place = this.#titles.get(id)?.place;
    return place ? { ...place, x: place.x + this.view.x, y: place.y + this.view.y } : null;
  }

  /** `origin` is where the board's own zero stands in the view, on a whole device pixel. */
  place(camera: Camera, size: ViewSize, origin: { x: number; y: number }): void {
    this.view.position.set(origin.x, origin.y);
    const bounds = this.#area.next(camera, size);
    if (!bounds) return;
    this.#ranked ??= [...this.#titles].sort(([, a], [, b]) => rankOf(a) - rankOf(b));
    this.#places = new TitlePlaces();
    for (const [id, title] of this.#ranked) {
      const { box, frame } = title;
      // A name stands about its box's top, so a box just under the view still shows its own.
      const seen =
        (frame !== null || box.w * camera.zoom >= MIN_ROOM) &&
        box.x < bounds.x + bounds.w &&
        box.x + box.w > bounds.x &&
        box.y > bounds.y &&
        box.y < bounds.y + bounds.h;
      const at = seen
        ? frame
          ? this.#onPill(frame, title.cut, camera.zoom)
          : this.#overScreen(id, title, camera.zoom)
        : null;
      if (!at) {
        this.#hide(title);
        continue;
      }
      title.place = { id, ...at.place };
      this.#places.take(title.place);
      this.#show(title, at.text);
    }
  }

  /** Before its lettering. */
  destroy(): void {
    for (const title of this.#titles.values()) this.#hide(title);
    this.view.destroy({ children: true });
    destroyDrawn(this.#pill);
  }

  /**
   * Whether a screen's name would stand on another screen, as every one does from afar. One laid
   * over its neighbour is no neighbour to it: it keeps its name.
   */
  #isOnNeighbour(id: string, box: Bounds, width: number, zoom: number): boolean {
    const h = (GAP + FONT_SIZE) / zoom;
    const place = { x: box.x, y: box.y - h, w: width / zoom, h };
    return this.#screens.search(place).some((other) => {
      const under = this.#titles.get(other)?.box;
      return other !== id && under && overlaps(under, place) && !overlaps(under, box);
    });
  }

  /** Above its screen, cut to its width, unless another name or screen is there. */
  #overScreen(id: string, { box, cut, end }: Title, zoom: number): Placed | null {
    const { text, width } = cut.fit(box.w * zoom - end);
    if (this.#isOnNeighbour(id, box, width, zoom)) return null;
    const x = this.#snap(box.x * zoom);
    const y = this.#snap(box.y * zoom - GAP - FONT_SIZE);
    const place = { x, y, w: width, h: HEIGHT };
    return this.#places.inTheWay(place) ? null : { text, place };
  }

  /**
   * Inside its section's corner while the band kept for it is as high as it and the section holds
   * most of it; above it else, free to run past the edge of a narrow one. On another's place, it
   * stands beside that one, or is left out.
   */
  #onPill(frame: Frame, cut: TitleCut, zoom: number): Placed | null {
    const w = frame.w * zoom;
    const about = 2 * PILL.padding;
    const inner = w - about - 2 * INSET;
    const full = cut.fit(Number.POSITIVE_INFINITY).width;
    const inside = frame.band * zoom >= BAND && (full <= inner || inner >= FREE);
    const { text, width } = cut.fit(inside ? inner : Math.max(w - about, FREE));
    // Cut to less than two letters, it says nothing.
    if (text === "" || (text !== cut.name && text.length < 3)) return null;
    const left = frame.x * zoom;
    const top = frame.y * zoom;
    const place = {
      x: this.#snap(inside ? left + INSET : left),
      y: this.#snap(inside ? top + INSET : top - ABOVE[frame.kind]),
      w: width + about,
      h: PILL.h,
    };
    const taken = this.#places.inTheWay(roomAbout(place));
    if (!taken) return { text, place };
    const beside = { ...place, x: taken.x + taken.w + APART.x, y: taken.y };
    const isPast = beside.x + beside.w > left + Math.max(w, FREE);
    return isPast || this.#places.inTheWay(roomAbout(beside)) ? null : { text, place: beside };
  }

  #show(title: Title, text: string): void {
    const { frame, place } = title;
    if (!place) return;
    const words = this.#lettering.write(text, this.#inkOf(title), title.words ?? undefined);
    if (words.parent !== this.#letters) this.#letters.addChild(words);
    title.words = words;
    if (!frame) {
      words.position.set(place.x, place.y);
      return;
    }
    words.position.set(this.#snap(place.x + PILL.padding), place.y + PILL_LETTERS);
    title.pill ??= this.#pills.addChild(this.#newPill());
    title.pill.position.set(place.x, place.y);
    title.pill.width = place.w;
    title.pill.tint = frame.pill;
  }

  #hide(title: Title): void {
    if (title.words) this.#lettering.drop(title.words);
    title.pill?.destroy();
    title.words = null;
    title.pill = null;
    title.place = null;
  }

  #newPill(): NineSliceSprite {
    const [leftWidth, rightWidth] = [PILL.radius, PILL.radius];
    const slices = { leftWidth, rightWidth, topHeight: PILL.radius, bottomHeight: PILL.radius };
    return new NineSliceSprite({ texture: this.#pill, ...slices, height: PILL.h });
  }

  #inkOf({ frame }: Title): number {
    return frame === null ? this.#inks.screenTitle : frame.pillInk;
  }

  #snap(value: number): number {
    return Math.round(value * this.#dpr) / this.#dpr;
  }
}

interface Placed {
  readonly text: string;
  readonly place: Bounds;
}

function rankOf({ frame }: Title): number {
  return frame?.order ?? Number.MAX_SAFE_INTEGER;
}

const roomAbout = ({ x, y, w, h }: Bounds): Bounds => ({
  x: x - APART.x,
  y: y - APART.y,
  w: w + 2 * APART.x,
  h: h + 2 * APART.y,
});

function roundedPill(density: number): Texture {
  const side = 2 * PILL.radius + 2;
  return drawnTexture({ w: side, h: side, density }, (ink) => {
    ink.beginPath();
    ink.roundRect(0, 0, side, side, PILL.radius);
    ink.fill();
  });
}
