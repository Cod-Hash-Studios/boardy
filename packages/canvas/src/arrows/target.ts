import { type Bounds, middleOf, type Point } from "../geometry/bounds";
import { Geometry, turned } from "../geometry/geometry";
import { angleOf, type BoardItem, isLine } from "../model/board-item";
import { outlineOf, radians } from "../tools/outline";

/** The right, the bottom, the left or the top. */
export type Side = 0 | 1 | 2 | 3;
export const SIDES = [0, 1, 2, 3] as const;
/** The way each side looks. */
export const WAYS = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
] as const satisfies readonly Point[];

export function opposite(side: Side): Side {
  return ((side + 2) % 4) as Side;
}

/** Between an arrow's end and what it points at, in board pixels. */
export const GAP = 4;
/** Nearer its edge than this, an end is at the edge: an agent's stands right on it. */
const RIM = 1;

/** What an arrow's end is tied to, as the arrow meets it. */
export interface Target {
  readonly item: BoardItem;
  /** Its inside a part of it, filled or not. */
  readonly whole: Geometry;
  readonly rim: Geometry;
  readonly box: Bounds;
  readonly middle: Point;
}

const targets = new WeakMap<BoardItem, Target>();

export function targetOf(item: BoardItem): Target {
  let target = targets.get(item);
  if (!target) {
    const whole = isLine(item)
      ? Geometry.rectangle(outlineOf(item).bounds, true)
      : outlineOf(item, true);
    const corners = [...whole.sides()].map(([, to]) => to);
    const rim = Geometry.polygon(corners, false);
    target = { item, whole, rim, box: whole.bounds, middle: middleOf(whole.bounds) };
    targets.set(item, target);
  }
  return target;
}

/** Whether a point is inside a target, `deep` from its edge at least. */
export function isIn({ whole, rim }: Target, point: Point, deep = RIM): boolean {
  return whole.distanceTo(point) === 0 && rim.distanceTo(point) > deep;
}

/**
 * How an end holds to its target. One put inside it stays at that place of it, given as parts of its
 * width and height. Any other is at its edge, wherever the arrow comes from; `side` is the one it is
 * at now.
 */
export type Anchor = { readonly inside: Point } | { readonly side: Side };

export function anchorOf(target: Target, end: Point): Anchor {
  if (!isIn(target, end)) return { side: sideOf(target, end) };
  const { x, y, w, h } = flat(target);
  const [at = end] = turned([end], -radians(angleOf(target.item)), target.middle);
  return { inside: { x: (at.x - x) / w, y: (at.y - y) / h } };
}

export function placeOf(target: Target, inside: Point): Point {
  const { x, y, w, h } = flat(target);
  const at = { x: x + inside.x * w, y: y + inside.y * h };
  return turned([at], radians(angleOf(target.item)), target.middle)[0] ?? at;
}

/** The box of a target, unturned. */
function flat({ item, box }: Target): Bounds {
  return isLine(item) ? box : item;
}

export function sideOf({ box, middle }: Target, point: Point): Side {
  const across = (point.x - middle.x) / (box.w || 1);
  const down = (point.y - middle.y) / (box.h || 1);
  if (Math.abs(across) >= Math.abs(down)) return across < 0 ? 2 : 0;
  return down < 0 ? 3 : 1;
}

/**
 * Where an arrow that comes from `from` straight to a target's middle meets its edge, short of it
 * by `gap`.
 */
export function edgeOf({ rim, middle }: Target, from: Point, gap: number): Point {
  const away = Math.hypot(from.x - middle.x, from.y - middle.y);
  const way =
    away === 0 ? WAYS[0] : { x: (from.x - middle.x) / away, y: (from.y - middle.y) / away };
  let reach = 0;
  for (const [a, b] of rim.sides()) {
    const side = { x: b.x - a.x, y: b.y - a.y };
    const cross = way.x * side.y - way.y * side.x;
    if (cross === 0) continue;
    const to = { x: a.x - middle.x, y: a.y - middle.y };
    const on = (to.x * way.y - to.y * way.x) / cross;
    if (on >= -1e-9 && on <= 1 + 1e-9) {
      reach = Math.max(reach, (to.x * side.y - to.y * side.x) / cross);
    }
  }
  // From inside, as from a section to what it holds, right on the edge: short of it, it would be in.
  const at = away < reach ? reach : reach + gap;
  return { x: middle.x + way.x * at, y: middle.y + way.y * at };
}

/** How far apart two boxes are along each side of the first, below zero where they run into it. */
export function apart(box: Bounds, other: Bounds, side: Side): number {
  if (side === 0) return other.x - box.x - box.w;
  if (side === 1) return other.y - box.y - box.h;
  if (side === 2) return box.x - other.x - other.w;
  return box.y - other.y - other.h;
}
