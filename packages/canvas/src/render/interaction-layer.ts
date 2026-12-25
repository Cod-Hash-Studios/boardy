import { Container, Sprite, Texture } from "pixi.js";
import type { Point } from "../geometry/bounds";
import { Geometry, turned } from "../geometry/geometry";
import type { Camera, ViewSize } from "./camera";
import { CursorLayer } from "./cursor-layer";
import { destroyDrawn, drawnTexture } from "./drawn-texture";
import { AT_REST, type Interaction, type Peer, type SelectionBox } from "./interaction";
import { LaidArea, MARGIN } from "./laid-area";
import type { Lettering } from "./lettering";
import { meets, outlined } from "./outlined";
import type { Look } from "./scene";
import { Strokes } from "./strokes";

/** In CSS pixels, as all that follows: one size at any zoom. */
const THIN = 1;
const BOLD = 2;
const HANDLE = 9;
const HANDLE_EDGE = 1.5;
const HANDLE_RADIUS = 2;
/** A side shorter than this has no room for a handle at each end: the box is moved, not resized. */
const MIN_SIDE = 24;
const MARQUEE_ALPHA = 0.08;

/**
 * What hands are at, over everything: what is hovered and selected, the handles, the marquee, the
 * guides, and the others with what they hold. A pan moves the layer alone; a zoom or a change lays
 * it again, what is out of view left out.
 */
export class InteractionLayer {
  readonly view = new Container({ isRenderGroup: true });
  readonly #marquee = new Sprite(Texture.WHITE);
  readonly #thin: Strokes;
  readonly #bold: Strokes;
  readonly #handles: Handles;
  readonly #cursors: CursorLayer;
  readonly #area = new LaidArea(MARGIN.interaction);
  #look: Look;
  #interaction: Interaction = AT_REST;
  #peers: readonly Peer[] = [];

  constructor(lettering: Lettering, look: Look, dpr: number) {
    this.#look = look;
    this.#thin = new Strokes(THIN, dpr);
    this.#bold = new Strokes(BOLD, dpr);
    this.#handles = new Handles(dpr);
    this.#cursors = new CursorLayer(lettering, dpr);
    this.#marquee.alpha = MARQUEE_ALPHA;
    this.view.addChild(
      this.#marquee,
      this.#bold.view,
      this.#thin.view,
      this.#handles.view,
      this.#cursors.view,
    );
  }

  setLook(look: Look): void {
    this.#look = look;
    this.#area.clear();
  }

  setInteraction(interaction: Interaction): void {
    this.#interaction = interaction;
    this.#area.clear();
  }

  setPeers(peers: readonly Peer[]): void {
    this.#peers = peers;
    this.#area.clear();
  }

  /** `origin` is where the board's own zero stands in the view, on a whole device pixel. */
  place(camera: Camera, size: ViewSize, origin: Point): void {
    this.view.position.set(origin.x, origin.y);
    const bounds = this.#area.next(camera, size);
    if (!bounds) return;
    const { zoom } = camera;
    const { accent, guide, handle, peerName } = this.#look;
    const { hovered, selected, selection, marquee, guides } = this.#interaction;
    this.#thin.begin();
    this.#bold.begin();
    const outline = (geometry: Geometry, strokes: Strokes, color: number) => {
      if (!meets(geometry.bounds, bounds)) return;
      for (const [from, to] of geometry.sides()) {
        strokes.draw(scaled(from, zoom), scaled(to, zoom), color);
      }
    };
    for (const peer of this.#peers) {
      for (const held of outlined(peer.selected, bounds)) outline(held, this.#bold, peer.color);
    }
    if (hovered) outline(hovered, this.#bold, accent);
    for (const one of outlined(selected, bounds)) outline(one, this.#thin, accent);
    if (selection) {
      outline(Geometry.rectangle(selection.box, false, selection.angle), this.#thin, accent);
    }
    this.#marquee.visible = marquee !== null;
    if (marquee) {
      this.#marquee.tint = accent;
      this.#marquee.position.set(marquee.x * zoom, marquee.y * zoom);
      this.#marquee.setSize(marquee.w * zoom, marquee.h * zoom);
      outline(Geometry.rectangle(marquee, false), this.#thin, accent);
    }
    for (const { from, to } of guides) {
      this.#thin.draw(scaled(from, zoom), scaled(to, zoom), guide);
    }
    this.#thin.end();
    this.#bold.end();
    this.#handles.place(selection, zoom, { edge: accent, face: handle });
    this.#cursors.place(this.#peers, zoom, bounds, peerName);
  }

  /** Before its lettering. */
  destroy(): void {
    this.#cursors.destroy();
    this.#handles.destroy();
    this.#thin.destroy();
    this.#bold.destroy();
    this.view.destroy({ children: true });
  }
}

/** The squares a selection is resized by, on its corners. */
class Handles {
  readonly view = new Container();
  readonly #edge: Texture;
  readonly #face: Texture;

  constructor(dpr: number) {
    this.#edge = square(HANDLE, HANDLE_RADIUS, dpr);
    this.#face = square(HANDLE - 2 * HANDLE_EDGE, HANDLE_RADIUS - HANDLE_EDGE / 2, dpr);
    for (let i = 0; i < 4; i++) {
      const handle = new Container();
      handle.addChild(
        new Sprite({ texture: this.#edge, anchor: 0.5 }),
        new Sprite({ texture: this.#face, anchor: 0.5 }),
      );
      this.view.addChild(handle);
    }
  }

  place(selection: SelectionBox | null, zoom: number, tints: { edge: number; face: number }): void {
    const points = selection ? handlesOf(selection, zoom) : [];
    for (const [index, handle] of this.view.children.entries()) {
      const at = points[index];
      handle.visible = at !== undefined;
      if (!at || !selection) continue;
      handle.position.set(at.x * zoom, at.y * zoom);
      handle.rotation = selection.angle;
      const [edge, face] = handle.children;
      if (edge) edge.tint = tints.edge;
      if (face) face.tint = tints.face;
    }
  }

  destroy(): void {
    this.view.destroy({ children: true });
    destroyDrawn(this.#edge);
    destroyDrawn(this.#face);
  }
}

/** Where a selection's handles stand on the board. */
function handlesOf({ box, angle, resizes }: SelectionBox, zoom: number): readonly Point[] {
  const { x, y, w, h } = box;
  if (!resizes || Math.min(w, h) * zoom < MIN_SIDE) return [];
  const middle = { x: x + w / 2, y: y + h / 2 };
  const at = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  return turned(at, angle, middle);
}

/** A white square, a clear pixel about it so that it stays smooth when turned. */
function square(side: number, radius: number, dpr: number): Texture {
  const clear = 1 / dpr;
  const whole = side + 2 * clear;
  return drawnTexture({ w: whole, h: whole, density: dpr }, (ink) => {
    ink.beginPath();
    ink.roundRect(clear, clear, side, side, radius);
    ink.fill();
  });
}

function scaled({ x, y }: Point, zoom: number): Point {
  return { x: x * zoom, y: y * zoom };
}
