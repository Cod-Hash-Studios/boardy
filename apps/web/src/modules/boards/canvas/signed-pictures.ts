import type { Point } from "@app/canvas/geometry/bounds";
import type { BoardRendererOptions } from "@app/canvas/render/board-renderer";
import type { Camera } from "@app/canvas/render/camera";
import { pictureFor } from "@app/canvas/render/picture-source";
import type { PageSnapshot, ScreenPlace } from "../engine/page-store";
import { farCutOf } from "./far-pictures";
import type { AheadScreen, FarPicture, ScreenPicture } from "./kept-copies";
import { imagesOf } from "./page-drawings";
import { picturesOf } from "./page-scene";

type TileSource = BoardRendererOptions["source"];

/**
 * The screens' images, and those placed on the page, read at the address the last read of the page
 * signed. Every read signs them all again: held here, a new address is no change of the scene, which
 * knows each image by its size.
 */
export class SignedPictures implements TileSource {
  readonly #source: TileSource;
  #page: Pick<PageSnapshot, "pageId" | "far" | "nodes" | "screens"> = {
    pageId: "",
    nodes: new Map(),
    screens: new Map(),
  };

  constructor(source: TileSource) {
    this.#source = source;
  }

  set page(page: PageSnapshot) {
    this.#page = page;
  }

  load(request: Parameters<TileSource["load"]>[0]): Promise<ImageBitmap | null> {
    const { still, imageWidth } = request;
    if (still.writing) return this.#source.load(request);
    const screen = this.#page.screens.get(still.id);
    const placed = this.#page.nodes.get(still.id)?.object;
    const pictures = screen ? this.#pictureOf(screen, imageWidth) : placed ? imagesOf(placed) : [];
    if (pictures.length === 0) return Promise.resolve(null);
    return this.#source.load({ ...request, still: { ...still, pictures } });
  }

  /** The one a screen is read from, seen `width` wide: a cut of its page's far view, else its own. */
  #pictureOf(screen: ScreenPlace, width: number): (ScreenPicture | FarPicture)[] {
    const own = pictureFor(this.#picturesOf(screen), width);
    if (!own) return [];
    const cut = farCutOf(this.#page.far, screen, width);
    return [cut ? { ...cut, own } : own];
  }

  /** What is read of each screen before it is looked at, the nearest to `middle` first. */
  aheadOf(middle: Point): AheadScreen[] {
    const far = ({ x, y, w, h }: ScreenPlace) =>
      Math.hypot(x + w / 2 - middle.x, y + h / 2 - middle.y);
    return [...this.#page.screens.values()]
      .sort((a, b) => far(a) - far(b))
      .flatMap((screen) => {
        const pictures = this.#picturesOf(screen);
        const sharp = pictures.find(({ size }) => size === "sharp") ?? null;
        const widest = pictures.findLast((picture) => picture !== sharp);
        if (!widest?.kept) return [];
        const { page, screen: id, version } = widest.kept;
        const mid = pictures.find(({ size }) => size === "small" && size !== widest.size) ?? null;
        return { page, screen: id, version, sharp, widest, mid };
      });
  }

  /**
   * The sharp image a zoom in from `was` to `now` is about to need, of the screen it closes on, the
   * one under the point it leaves in place: `null` for any other move.
   */
  closingOn(was: Camera, now: Camera, dpr: number): ScreenPicture | null {
    if (now.zoom <= was.zoom) return null;
    const still = 1 / was.zoom - 1 / now.zoom;
    const x = now.x + (now.x - was.x) / still / now.zoom;
    const y = now.y + (now.y - was.y) / still / now.zoom;
    for (const screen of this.#page.screens.values()) {
      if (x < screen.x || y < screen.y || x > screen.x + screen.w || y > screen.y + screen.h)
        continue;
      const pictures = this.#picturesOf(screen);
      // One level ahead of what the view shows.
      const next = pictureFor(pictures, screen.w * now.zoom * dpr * 2);
      if (next?.size === "sharp") return next;
    }
    return null;
  }

  /** Those of a screen whose drawing has a name that lasts are kept from one visit to the next. */
  #picturesOf(screen: ScreenPlace): ScreenPicture[] {
    const { id, drawing: version } = screen;
    const pictures = picturesOf(screen);
    if (!version) return pictures;
    const kept = { page: this.#page.pageId, screen: id, version };
    return pictures.map((picture) => ({ ...picture, kept }));
  }
}
