import { type Bounds, middleOf, type Point } from "../geometry/bounds";
import { turned } from "../geometry/geometry";
import type { SelectionBox } from "../render/interaction";
import type { Cursor } from "./tool";

/** Which sides of a box are in hand: -1 the left or the top one, 1 the other, 0 neither. */
export interface ResizeGrip {
  readonly x: -1 | 0 | 1;
  readonly y: -1 | 0 | 1;
}

export type Grip = { readonly resize: ResizeGrip } | { readonly rotate: ResizeGrip };

/** In CSS pixels, as all that follows. */
const CORNER = 8;
const SIDE = 5;
/** How far outside a corner it is turned from. */
const TURN = 22;
/** Under this the box is only moved: `InteractionLayer` draws no handle on it. */
const MIN_SIDE = 24;

/** What of a selection's box a point has in hand; `turns`, whether it can be rotated. */
export function gripAt(
  { box, angle, resizes }: SelectionBox,
  turns: boolean,
  point: Point,
  zoom: number,
): Grip | null {
  if (Math.min(box.w, box.h) * zoom < MIN_SIDE) return null;
  const [at = point] = turned([point], -angle, middleOf(box));
  const x = sideOf((at.x - box.x) * zoom, box.w * zoom);
  const y = sideOf((at.y - box.y) * zoom, box.h * zoom);
  if (resizes && x.near <= CORNER && y.near <= CORNER) {
    return { resize: { x: x.side, y: y.side } };
  }
  if (resizes && x.near <= SIDE && y.past <= 0) return { resize: { x: x.side, y: 0 } };
  if (resizes && y.near <= SIDE && x.past <= 0) return { resize: { x: 0, y: y.side } };
  const outside = x.past > 0 || y.past > 0;
  if (turns && outside && Math.hypot(x.near, y.near) <= TURN) {
    return { rotate: { x: x.side, y: y.side } };
  }
  return null;
}

/** The nearer end of a line of this length, how far it is, and how far past the line the point is. */
function sideOf(at: number, length: number): { side: -1 | 1; near: number; past: number } {
  const side = at < length / 2 ? -1 : 1;
  return {
    side,
    near: Math.abs(side < 0 ? at : at - length),
    past: Math.max(-at, at - length),
  };
}

export function cursorOf(grip: Grip, angle: number): Cursor {
  const { x, y } = "resize" in grip ? grip.resize : grip.rotate;
  return {
    kind: "resize" in grip ? "resize" : "rotate",
    angle: Math.atan2(y, x) + angle,
  };
}

export interface Resized {
  readonly box: Bounds;
  /** The side in hand went past the other one. */
  readonly flipX: boolean;
  readonly flipY: boolean;
}

export interface ResizeRule {
  /** Width and height keep their proportion. */
  readonly keep: boolean;
  /** Both sides go from the middle, which stays. */
  readonly centre: boolean;
  /** Sizes are whole pixels. */
  readonly whole: boolean;
  /** How small and how large it may be, as a part of what it is. */
  readonly min: number;
  readonly max: number;
  readonly flips: boolean;
}

/** A box turned by `angle` (radians) whose `grip` went by `delta` on the board. */
export function resized(
  box: Bounds,
  angle: number,
  grip: ResizeGrip,
  delta: Point,
  { keep, centre, whole, min, max, flips }: ResizeRule,
): Resized {
  const [along = delta] = turned([delta], -angle, { x: 0, y: 0 });
  const reach = centre ? 2 : 1;
  const grownX = grip.x * along.x * reach;
  const grownY = grip.y * along.y * reach;
  let w = box.w + grownX;
  let h = box.h + grownY;
  if (keep) {
    // A corner follows the pointer along the diagonal: neither side leads, so none takes over.
    const [length, grown] =
      grip.x !== 0 && grip.y !== 0
        ? [box.w ** 2 + box.h ** 2, grownX * box.w + grownY * box.h]
        : grip.x !== 0
          ? [box.w, grownX]
          : [box.h, grownY];
    const lead = Math.max(box.w, box.h);
    // A pixel long at least: brought onto the corner that stays, it would be nothing for good.
    const least = lead > 0 ? Math.max(min, Math.min(1, 1 / lead)) : min;
    let scale = Math.min(max, Math.max(least, 1 + grown / (length || 1)));
    if (whole && lead > 0) scale = Math.max(1, Math.round(lead * scale)) / lead;
    w = box.w * scale;
    h = box.h * scale;
  }
  const side = (length: number, was: number, held: number) => {
    if (keep || held === 0) return { length, flip: false };
    const flip = flips && length < 0;
    const size = flip ? -length : length;
    const bounded = Math.min(was * max, Math.max(was * min, 1, size));
    return { length: whole ? Math.max(1, Math.round(bounded)) : bounded, flip };
  };
  const x = side(w, box.w, grip.x);
  const y = side(h, box.h, grip.y);
  const middle = middleOf(box);
  // The side that stays, then the middle of what is now between it and the one in hand.
  const shift = (held: number, was: number, { length, flip }: { length: number; flip: boolean }) =>
    centre ? 0 : (held * ((flip ? -length : length) - was)) / 2;
  const [moved = middle] = turned(
    [{ x: middle.x + shift(grip.x, box.w, x), y: middle.y + shift(grip.y, box.h, y) }],
    angle,
    middle,
  );
  return {
    box: { x: moved.x - x.length / 2, y: moved.y - y.length / 2, w: x.length, h: y.length },
    flipX: x.flip,
    flipY: y.flip,
  };
}
