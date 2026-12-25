import { pathOf } from "@app/canvas/arrows/arrows";
import { enclosing } from "@app/canvas/geometry/bounds";
import { SpatialIndex } from "@app/canvas/geometry/spatial-index";
import type { BoardItem } from "@app/canvas/model/board-item";
import type { Drawing } from "@app/canvas/render/scene";
import type { BoardObject } from "@app/types/modules/boards/dto";
import { textInkOn } from "@/lib/color";
import type { Rect } from "../engine/changes";
import type { PageNode, PageSnapshot, ScreenPlace } from "../engine/page-store";
import { Kept } from "./kept";
import { itemOf, screenItemOf } from "./page-ranks";

type Drawn = Extract<BoardItem, { typeName: "object" }>;
type Image = NonNullable<Drawing["pictures"]>[number];

const WHITE = 0xffffff;
const BLACK = 0x000000;

const inkOver = (fill: string) => (textInkOn(fill) === "light" ? WHITE : BLACK);

interface Known {
  readonly source: PageNode;
  /** What an arrow goes from and to, as it was: moved, they bend it. */
  readonly ends: readonly [from: End, to: End];
  readonly drawing: Drawing;
}
type End = PageNode | ScreenPlace | undefined;
const NO_ENDS: Known["ends"] = [undefined, undefined];

/**
 * The page's texts, shapes, arrows, strokes and images as the canvas is told of them. It knows what
 * it told last: a page read again gives what differs and nothing else, whatever the page's size.
 */
export class PageDrawings {
  readonly #known = new Kept<Known>();
  /** The filled shapes, which words with no colour of their own are read on (BRD-42). */
  readonly #grounds = new Kept<{ readonly source: PageNode; readonly fill: string }>();
  readonly #groundsAt = new SpatialIndex();
  #ink = BLACK;

  /** `ink` is what an object with no colour of its own is drawn in. */
  changesTo(
    page: PageSnapshot,
    ranks: ReadonlyMap<string, number>,
    ink: number,
  ): { put: Drawing[]; removed: string[] } {
    const objects = [...page.nodes.values()].filter(({ kind }) => kind === "object");
    const touched = this.#readGrounds(objects);
    const about = enclosing(touched);
    const isSameInk = ink === this.#ink;
    this.#ink = ink;
    const put: Drawing[] = [];
    const left = this.#known.update(objects, (source, was) => {
      const object = objectOf(source, was);
      if (!object) return null;
      const ends = endsOf(object, page);
      // Words with no colour of their own are read on the shape under them.
      const isRead = object.kind === "note" && !source.color;
      const isSame =
        isSameInk &&
        was?.source === source &&
        was.drawing.order === (ranks.get(source.id) ?? 0) &&
        was.ends[0] === ends[0] &&
        was.ends[1] === ends[1] &&
        !(isRead && about && isOn(source, about) && touched.some((one) => isOn(source, one)));
      if (isSame) return was;
      const made = this.#drawingOf(source, object, ends, ranks);
      const isLike = object === was?.drawing.object;
      const drawing = isLike ? keeping(made, was.drawing) : made;
      if (drawing !== was?.drawing) put.push(drawing);
      return { source, ends, drawing };
    });
    return { put, removed: left.map(({ source }) => source.id) };
  }

  /** An object as it was last told. */
  drawingOf(id: string): Drawing | undefined {
    return this.#known.get(id)?.drawing;
  }

  /** What an object's words are drawn in; the board's ink for one it does not know. */
  wordsInkOf(id: string): number {
    return this.#known.get(id)?.drawing.wordsInk ?? this.#ink;
  }

  #drawingOf(
    node: PageNode,
    object: Drawn,
    ends: Known["ends"],
    ranks: ReadonlyMap<string, number>,
  ): Drawing {
    const ink = node.color ? Number.parseInt(node.color.slice(1), 16) : this.#ink;
    return {
      object,
      order: ranks.get(node.id) ?? 0,
      ink,
      wordsInk: this.#wordsInkOf(node, object, ink, ranks),
      ...(object.kind === "arrow"
        ? { path: pathOf(object, itemAt(ends[0]), itemAt(ends[1])) }
        : {}),
      ...(object.kind === "image" && node.object ? { pictures: imagesOf(node.object) } : {}),
    };
  }

  #wordsInkOf(
    node: PageNode,
    object: Drawn,
    ink: number,
    ranks: ReadonlyMap<string, number>,
  ): number {
    if (object.kind === "shape")
      return object.fill === undefined ? this.#ink : inkOver(object.fill);
    if (object.kind !== "note" || node.color) return ink;
    // On the top filled shape under their middle: a fill is a colour chosen, the same in both
    // themes, where the theme's ink would be light on light.
    const rankOf = (id: string) => ranks.get(id) ?? 0;
    const under = this.#groundsAt
      .search({ x: node.x + node.w / 2, y: node.y + node.h / 2, w: 0, h: 0 })
      .filter((id) => rankOf(id) < rankOf(node.id))
      .reduce<string | null>((top, id) => (top && rankOf(top) > rankOf(id) ? top : id), null);
    const fill = under && this.#grounds.get(under)?.fill;
    return fill ? inkOver(fill) : ink;
  }

  /** The filled shapes as they now are; answers those that came, changed or left, as before and after. */
  #readGrounds(objects: readonly PageNode[]): Rect[] {
    const touched: Rect[] = [];
    const left = this.#grounds.update(objects, (source, was) => {
      const fill = source.object?.kind === "shape" && source.object.fill;
      if (!fill) return null;
      if (was?.source === source) return was;
      this.#groundsAt.put([[source.id, source]]);
      touched.push(source, ...(was ? [was.source] : []));
      return { source, fill };
    });
    this.#groundsAt.remove(left.map(({ source }) => source.id));
    touched.push(...left.map(({ source }) => source));
    return touched;
  }
}

/** An image's file, or a video's first image: how wide it is, only who reads it knows. */
export function imagesOf(object: BoardObject): Image[] {
  // Empty for a file that is gone: asked for, it would be again every few seconds.
  return object.kind === "image" && object.url
    ? [{ url: object.url, width: Number.POSITIVE_INFINITY }]
    : [];
}

const isOn = ({ x, y, w, h }: Rect, ground: Rect) =>
  x + w / 2 >= ground.x &&
  x + w / 2 <= ground.x + ground.w &&
  y + h / 2 >= ground.y &&
  y + h / 2 <= ground.y + ground.h;

function endsOf(object: Drawn, { nodes, screens }: PageSnapshot): Known["ends"] {
  if (object.kind !== "arrow") return NO_ENDS;
  const at = (id: string | null) => (id === null ? undefined : (nodes.get(id) ?? screens.get(id)));
  return [at(object.fromId), at(object.toId)];
}

const itemAt = (end: End): BoardItem | undefined =>
  end && ("kind" in end ? (itemOf(end) ?? undefined) : screenItemOf(end));

/** A drawn node as the canvas reads it: one that only moved keeps all else that was read of it. */
function objectOf(node: PageNode, was: Known | undefined): Drawn | null {
  if (was?.source === node) return was.drawing.object;
  if (was && was.source.object === node.object && was.source.color === node.color) {
    const { parentId, x, y, w, h } = node;
    const { object } = was.drawing;
    const isStill =
      object.parentId === parentId &&
      object.x === x &&
      object.y === y &&
      object.w === w &&
      object.h === h;
    return isStill ? object : { ...object, parentId, x, y, w, h };
  }
  const item = itemOf(node);
  if (item?.typeName !== "object") return null;
  return was ? keeping(item, was.drawing.object) : item;
}

/**
 * What did not change stays the very object it was, `was` itself when nothing did: the canvas knows
 * by that what it has not to draw again. An image's address, signed again at each read, is no change.
 */
function keeping<T extends object>(made: T, was: T): T {
  const before = was as Record<string, unknown>;
  const kept = Object.entries(made).map(([field, value]): [string, unknown] => {
    const old = before[field];
    if (value === old || typeof value !== "object" || value === null) return [field, value];
    const isSame =
      field === "pictures"
        ? (value as Image[]).length === (old as Image[] | undefined)?.length
        : JSON.stringify(value) === JSON.stringify(old);
    return [field, isSame ? old : value];
  });
  const isWhole =
    kept.length === Object.keys(was).length &&
    kept.every(([field, value]) => value === before[field]);
  return isWhole ? was : (Object.fromEntries(kept) as T);
}
