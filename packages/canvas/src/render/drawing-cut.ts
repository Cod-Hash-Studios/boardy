import { headsOf } from "../arrows/arrows";
import type { ArrowPath } from "../arrows/path";
import { inkOf, WIDEST_PENCIL } from "../freehand/ink";
import { type Bounds, enclosing, type Point } from "../geometry/bounds";
import {
  type Arrow,
  type BoardItem,
  type BoardObject,
  isLine,
  type Shape,
} from "../model/board-item";
import { halfWidthOf, thicknessOf } from "../shapes/line-width";
import { shapeOutline } from "../shapes/shape-outline";
import { SIZE } from "../shapes/words";
import { outlineOf } from "../tools/outline";
import { addInside, addLine, dashed, noTriangles, outside, type Triangles } from "./ribbon";
import type { Drawing } from "./scene";

/** What is drawn of an object besides its words and its image, from the object's own `x` and `y`. */
export interface Cut {
  /** In its fill; none for one that has no fill. */
  readonly inside: Triangles | null;
  /** In its ink. */
  readonly line: Triangles;
}

/** A head's wing, in board pixels, up to a line's width; past it, it grows with the line. */
const WING = 30;
const WING_OF_WIDTH = 20;
/** How much wider than its line a dash is drawn, to weigh as much to the eye. */
const WIDER = 0.5;
/** Two points this near, in board pixels, are one: what a sum of moves leaves between them. */
const SAME = 1e-3;
/** More dashes than this say nothing more, and would weigh: a longer line has longer ones. */
const MOST_DASHES = 2000;
/** What a dash and its gap take in the view for the two to be told apart, in device pixels. */
const LEAST_DASH = 2;

/** `density` device pixels to a pixel of the board; `label`, the box an arrow's words stand in. */
export function cutOf({ object, path }: Drawing, density: number, label: Bounds | null): Cut {
  const line = noTriangles();
  if (object.kind === "draw") {
    addLine(line, inkOf(object), false, density);
    return { inside: null, line };
  }
  if (object.kind === "shape") {
    const outline = outlineOfShape(object);
    const inside = object.fill === undefined ? null : noTriangles();
    if (inside) addInside(inside, outline, density);
    addStroke(line, object, [...outline, ...outline.slice(0, 1)], true, density);
    return { inside, line };
  }
  if (object.kind !== "arrow" || !path) return { inside: null, line };
  const { parts, heads } = linesOfArrow(object, path, label);
  for (const part of parts) addStroke(line, object, fromCorner(object, part), false, density);
  const r = thicknessOf(object) / 2;
  for (const head of heads) addLine(line, wide(fromCorner(object, head), r), false, density);
  return { inside: null, line };
}

/** An arrow's line, the parts of it out of the box its words stand in, and its heads, on the board. */
export function linesOfArrow(
  arrow: Arrow,
  path: ArrowPath,
  label: Bounds | null,
): { parts: readonly (readonly Point[])[]; heads: readonly (readonly Point[])[] } {
  const wing = Math.max(WING, WING_OF_WIDTH * thicknessOf(arrow));
  const parts = label ? outside(path.points, label) : [path.points];
  return { parts, heads: headsOf(arrow, path, wing) };
}

/** The box all that is drawn of an object is in, on the board. */
export function boundsOf({ object, path }: Drawing): Bounds {
  let box: Bounds = path && path.points.length > 0 ? around(path.points) : object;
  let room = halfWidthOf(object) + WIDER / 2;
  if (object.kind === "arrow") {
    room += Math.max(WING, WING_OF_WIDTH * thicknessOf(object)) / 2;
    // As wide as its letters could be: they are measured once in view.
    const lines = (object.label?.text ?? "").split("\n");
    room += (Math.max(lines.length, ...lines.map(({ length }) => length)) * SIZE) / 2;
  } else if (isLine(object)) {
    box = around(object.points.map(({ x, y }) => ({ x: object.x + x, y: object.y + y })));
    if (object.kind === "draw") room *= WIDEST_PENCIL;
  } else box = outlineOf(object).bounds;
  return { x: box.x - room, y: box.y - room, w: box.w + 2 * room, h: box.h + 2 * room };
}

/** Whether two states of an object are cut and written alike: it was moved, or put elsewhere in the pile. */
export function isAlike(a: Drawing, b: Drawing): boolean {
  if (a.wordsInk !== b.wordsInk || !isSamePath(a, b)) return false;
  const isSame = (field: string) =>
    a.object[field as keyof BoardObject] === b.object[field as keyof BoardObject] ||
    PLACE.has(field);
  for (const field in a.object) if (!isSame(field)) return false;
  for (const field in b.object) if (!(field in a.object) && !isSame(field)) return false;
  return true;
}

/** Where an object is and what holds it: nothing it is cut or written by. */
const PLACE: ReadonlySet<string> = new Set(["x", "y", "parentId", "group", "locked", "layer"]);

/** Whether an arrow's path is the same from its own corner: dragged whole, it is not cut again. */
function isSamePath(a: Drawing, b: Drawing): boolean {
  if (a.path === b.path) return true;
  const [one, other] = [a.path?.points ?? [], b.path?.points ?? []];
  if (one.length !== other.length) return false;
  const [dx, dy] = [b.object.x - a.object.x, b.object.y - a.object.y];
  return one.every(({ x, y }, at) => {
    const now = other[at];
    return now !== undefined && Math.hypot(now.x - x - dx, now.y - y - dy) < SAME;
  });
}

/** A shape's corners, from its own. */
export function outlineOfShape(shape: Shape): Point[] {
  const item: BoardItem = { ...shape, x: 0, y: 0 };
  const outline = shapeOutline(item) ?? outlineOf(item);
  return [...outline.sides()].map(([, to]) => to);
}

function addStroke(
  to: Triangles,
  item: Pick<Shape, "width" | "unit" | "dash">,
  line: readonly Point[],
  closed: boolean,
  density: number,
): void {
  const width = thicknessOf(item);
  if (!item.dash) {
    addLine(to, wide(closed ? line.slice(0, -1) : line, width / 2), closed, density);
    return;
  }
  const { on, off, r } = dashOf(item);
  const step = on + off;
  // Round ends reach past a dash on both its sides.
  if (step * density < LEAST_DASH) {
    addLine(to, wide(line, r), false, density, Math.min(1, (on + width) / step));
    return;
  }
  const long = lengthOf(line);
  const by = Math.max(1, long / step / MOST_DASHES);
  for (const dash of dashed(line, on * by, off * by)) addLine(to, wide(dash, r), false, density);
}

/** How long a dash and its gap are, in board pixels, and half how wide it is drawn. */
export function dashOf(item: Pick<Shape, "width" | "unit" | "dash">) {
  const width = thicknessOf(item);
  const [on, off] = item.dash === "dashed" ? [8, 8 + width] : [1.5, 6 + width];
  return { on, off, r: (width + WIDER) / 2 };
}

const wide = (line: readonly Point[], r: number) => line.map(({ x, y }) => ({ x, y, r }));

const fromCorner = (corner: Point, points: readonly Point[]): Point[] =>
  points.map(({ x, y }) => ({ x: x - corner.x, y: y - corner.y }));

function around(points: readonly Point[]): Bounds {
  const box = enclosing(points.map(({ x, y }) => ({ x, y, w: 0, h: 0 })));
  return box ?? { x: 0, y: 0, w: 0, h: 0 };
}

function lengthOf(line: readonly Point[]): number {
  return line.reduce((length, to, at) => {
    const from = line[at - 1] ?? to;
    return length + Math.hypot(to.x - from.x, to.y - from.y);
  }, 0);
}
