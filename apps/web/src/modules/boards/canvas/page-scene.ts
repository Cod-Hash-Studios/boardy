import { sameRecord } from "@app/canvas/model/diff";
import type { Frame, Screen } from "@app/canvas/render/scene";
import { BOARD_LAYOUT } from "@app/types/modules/boards/layout";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import type { PageNode, PageSnapshot, ScreenPlace } from "../engine/page-store";
import { titledAbove } from "../engine/tree";
import { Kept } from "./kept";

/** The colours a zone and a section are filled with, `0xRRGGBB`. */
export interface Tints {
  /** Its level's grey, by how many zones and sections hold it. */
  level(depth: number): number;
  /** A name's ink on that grey. */
  readonly title: number;
  /** And on a colour of its own. */
  titleOn(own: string): number;
  /** Its own colour, `#rrggbb`, worn over that grey. */
  worn(own: string, depth: number, kind: "zone" | "section"): number;
}

/** What is written over a screen. */
export type ScreenTitle = Pick<Screen, "name" | "nameEnd">;

interface ToldFrame {
  readonly source: PageNode;
  /** What it was painted by, its own colour aside. */
  readonly tints: Tints;
  readonly depth: number;
  readonly frame: Frame;
}

/**
 * The page's zones, sections and screens as the canvas is told of them. It knows what it told last:
 * a page read again gives what differs and nothing else, whatever the page's size.
 */
export class PageScene {
  readonly #frames = new Kept<ToldFrame>();
  readonly #screens = new Kept<{ readonly source: ScreenPlace; readonly screen: Screen }>();

  /** A zone or a section as it was last told. */
  frameOf(id: string): Frame | undefined {
    return this.#frames.get(id)?.frame;
  }

  /** A screen as it was last told. */
  screenOf(id: string): Screen | undefined {
    return this.#screens.get(id)?.screen;
  }

  /** `ranks` is each one's place in the pile (`page-ranks.ts`), `titleOf` what is written over a screen. */
  changesTo(
    page: PageSnapshot,
    ranks: ReadonlyMap<string, number>,
    tints: Tints,
    titleOf: (screen: ScreenPlace) => ScreenTitle,
  ): { frames: Frame[]; screens: Screen[]; removed: string[] } {
    const above = titledAbove(page);
    const depthOf = depthsOf(page);
    const frames: Frame[] = [];
    const screens: Screen[] = [];
    const sections = [...page.nodes.values()].filter(({ kind }) => kind !== "object");
    const framesLeft = this.#frames.update(sections, (source, was) => {
      const depth = depthOf(source);
      const band = source.kind === "zone" || above.has(source.id) ? 0 : BOARD_LAYOUT.titleBand;
      const order = ranks.get(source.id) ?? 0;
      const isPainted = was?.tints === tints && was.depth === depth;
      if (
        isPainted &&
        was.source === source &&
        was.frame.band === band &&
        was.frame.order === order
      )
        return was;
      const made = frameOf(source, tints, { depth, band, order });
      const isSame = was !== undefined && sameRecord(was.frame, made);
      if (!isSame) frames.push(made);
      return { source, tints, depth, frame: isSame ? was.frame : made };
    });
    const screensLeft = this.#screens.update(page.screens.values(), (source, was) => {
      const title = titleOf(source);
      const order = ranks.get(source.id) ?? 0;
      if (was?.source === source && was.screen.name === title.name && was.screen.order === order)
        return was;
      const made = screenOf(source, title, order, was?.screen);
      const isSame = was !== undefined && sameRecord(was.screen, made);
      if (!isSame) screens.push(made);
      return { source, screen: isSame ? was.screen : made };
    });
    const removed = [...framesLeft, ...screensLeft].map(({ source }) => source.id);
    return { frames, screens, removed };
  }
}

function frameOf(
  { id, kind, name, color, x, y, w, h }: PageNode,
  tints: Tints,
  { depth, band, order }: { depth: number; band: number; order: number },
): Frame {
  const at = kind === "zone" ? "zone" : "section";
  const level = tints.level(depth);
  return {
    id,
    kind: at,
    name,
    fill: color ? tints.worn(color, depth, at) : level,
    // Its name in its own colour, or in its level's grey, as it is.
    pill: color ? Number.parseInt(color.slice(1), 16) : level,
    pillInk: color ? tints.titleOn(color) : tints.title,
    band,
    order,
    x,
    y,
    w,
    h,
  };
}

/** `was` is the screen as it was told: the same images are the very ones it had. */
function screenOf(source: ScreenPlace, title: ScreenTitle, order: number, was?: Screen): Screen {
  const { id, x, y, w, h, previewVersion } = source;
  const made = picturesOf(source).map(({ size, width }) => ({ url: size, width }));
  const isSame =
    was?.pictures.length === made.length &&
    made.every(({ url, width }, at) => {
      const before = was.pictures[at];
      return before?.url === url && before.width === width;
    });
  const pictures = isSame ? was.pictures : made;
  return { id, ...title, x, y, w, h, order, version: previewVersion ?? "", pictures };
}

export type PictureSize = "thumb" | "small" | "large" | "sharp";

/** A screen's images: which, how wide each was drawn (`imageScale` and `sharpScale`, the API's), and where it is read. */
export function picturesOf({
  w,
  h,
  thumbUrl,
  previewUrl,
  largeUrl,
  sharpUrl,
}: Pick<ScreenPlace, "w" | "h" | "thumbUrl" | "previewUrl" | "largeUrl" | "sharpUrl">): {
  size: PictureSize;
  width: number;
  url: string;
}[] {
  const { thumbWidth, smallWidth, smallPixels, largeWidth, sharpPixels, drawPixels, drawSide } =
    SCREEN_LIMITS;
  const within = (width: number, pixels: number) =>
    Math.min(width, Math.sqrt((pixels * w) / h), (drawSide * w) / h);
  const all = [
    { size: "thumb", width: Math.min(w, thumbWidth), url: thumbUrl },
    { size: "small", width: within(smallWidth, smallPixels), url: previewUrl },
    { size: "large", width: within(largeWidth, drawPixels), url: largeUrl },
    { size: "sharp", width: within(2 * w, sharpPixels), url: sharpUrl },
  ] as const;
  return all.flatMap(({ size, width, url }) => (url ? [{ size, width, url }] : []));
}

/**
 * How many zones and sections hold a node: none for one on the bare page. What holds one holds
 * others: its own depth is worked out once.
 */
function depthsOf({ nodes }: PageSnapshot): (node: PageNode) => number {
  const depths = new Map<string, number>();
  const depthOf = ({ id, parentId }: PageNode): number => {
    if (!parentId) return 0;
    const known = depths.get(id);
    if (known !== undefined) return known;
    // Said first, so that the walk ends: what would hold itself is held by none.
    depths.set(id, -1);
    const holder = nodes.get(parentId);
    const depth = holder ? depthOf(holder) + 1 : 1;
    depths.set(id, depth);
    return depth;
  };
  return depthOf;
}
