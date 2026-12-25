export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A box: its top left corner, its width and its height, neither below zero. */
export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Whether two boxes share an area, however thin: two that only touch do not. */
export function overlaps(a: Bounds, b: Bounds): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Whether two boxes touch at all, their sides included. */
export function meets(a: Bounds, b: Bounds): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

export function holds(outer: Bounds, inner: Bounds): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.w >= inner.x + inner.w &&
    outer.y + outer.h >= inner.y + inner.h
  );
}

/** The smallest box that holds each of these; none for none. */
export function enclosing(boxes: Iterable<Bounds>): Bounds | null {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const { x, y, w, h } of boxes) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  return left > right ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

/** A box and as much again as `by` on each side. */
export function grown({ x, y, w, h }: Bounds, by: number): Bounds {
  return { x: x - by, y: y - by, w: w + 2 * by, h: h + 2 * by };
}

export function middleOf({ x, y, w, h }: Bounds): Point {
  return { x: x + w / 2, y: y + h / 2 };
}

/** To a tenth of a pixel, which is what the API counts a line's size on. */
export function tenths({ x, y }: Point): Point {
  return { x: Math.round(x * 10) / 10 + 0, y: Math.round(y * 10) / 10 + 0 };
}
