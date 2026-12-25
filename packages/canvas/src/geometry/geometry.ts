import { type Bounds, middleOf, type Point } from "./bounds";

/** How far a curve's points may leave it inwards, in board pixels: under half a pixel at 400 %. */
const FLATNESS = 0.1;

/** A run of points on the board, joined by straight lines. */
interface Outline {
  readonly points: readonly Point[];
  /** Whether the last point is joined to the first. */
  readonly closed: boolean;
  /** Whether its inside is a part of it. Only a closed one's can be. */
  readonly filled: boolean;
}

/**
 * Where an object is on the board, whatever its kind and whatever draws it: what a press lands on
 * and what a marquee takes. Every kind is made of outlines of points, so all are asked alike.
 */
export class Geometry {
  readonly #outlines: readonly Outline[];
  /** The smallest box that holds it. */
  readonly bounds: Bounds;
  /** Half how wide its ink is at its widest, for a line whose width does not say it: a pencil's. */
  readonly halfWidth: number | undefined;

  private constructor(outlines: readonly Outline[], halfWidth?: number) {
    this.#outlines = outlines;
    this.bounds = boundsOf(outlines);
    this.halfWidth = halfWidth;
  }

  /** `angle` is in radians, clockwise on the board, about the box's middle, here and below. */
  static rectangle(box: Bounds, filled: boolean, angle = 0): Geometry {
    const { x, y, w, h } = box;
    const corners = [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ];
    return Geometry.polygon(turned(corners, angle, middleOf(box)), filled);
  }

  /** The ellipse that fills a box. */
  static ellipse(box: Bounds, filled: boolean, angle = 0): Geometry {
    const middle = middleOf(box);
    const radius = Math.max(box.w, box.h) / 2;
    const half = radius > FLATNESS ? Math.acos(1 - FLATNESS / radius) : Math.PI / 4;
    // A multiple of four, so that it reaches the four sides of its box.
    const count = Math.max(8, 4 * Math.ceil(Math.PI / half / 4));
    const points = Array.from({ length: count }, (_, index) => {
      const at = (index * 2 * Math.PI) / count;
      return {
        x: middle.x + (box.w / 2) * Math.cos(at),
        y: middle.y + (box.h / 2) * Math.sin(at),
      };
    });
    return Geometry.polygon(turned(points, angle, middle), filled);
  }

  static polygon(points: readonly Point[], filled: boolean): Geometry {
    return new Geometry([{ points, closed: true, filled }]);
  }

  /** An open line through these points; one point alone is a dot. */
  static line(points: readonly Point[], halfWidth?: number): Geometry {
    return new Geometry([{ points, closed: false, filled: false }], halfWidth);
  }

  /** Several as one: a group, or an arrow and its label. */
  static group(parts: readonly Geometry[]): Geometry {
    return new Geometry(parts.flatMap((part) => part.#outlines));
  }

  /** The lines it is made of, each from a point to the next. */
  *sides(): Generator<[Point, Point]> {
    for (const outline of this.#outlines) yield* sidesOf(outline);
  }

  /** How far a point is from it: zero inside what is filled. */
  distanceTo(point: Point): number {
    let nearest = Number.POSITIVE_INFINITY;
    for (const outline of this.#outlines) {
      if (outline.filled && isInside(outline.points, point)) return 0;
      for (const [from, to] of sidesOf(outline)) {
        nearest = Math.min(nearest, distanceToSide(point, from, to));
      }
    }
    return nearest;
  }

  /** Whether any of it is in a box, its sides included. */
  touches(box: Bounds): boolean {
    return this.#outlines.some((outline) => {
      for (const [from, to] of sidesOf(outline)) if (crosses(from, to, box)) return true;
      // None of its line is in the box: the box is wholly inside it, or wholly out.
      return outline.filled && isInside(outline.points, box);
    });
  }
}

/** Points turned by an angle in radians, clockwise on the board. */
export function turned(points: readonly Point[], angle: number, about: Point): readonly Point[] {
  if (angle === 0) return points;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return points.map(({ x, y }) => {
    const across = x - about.x;
    const down = y - about.y;
    return { x: about.x + across * cos - down * sin, y: about.y + across * sin + down * cos };
  });
}

function boundsOf(outlines: readonly Outline[]): Bounds {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const { points } of outlines) {
    for (const { x, y } of points) {
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (left > right) throw new Error("A geometry has one point at least");
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** The lines from each point to the next; a point alone is a line of no length. */
function* sidesOf({ points, closed }: Outline): Generator<[Point, Point]> {
  let from = closed || points.length === 1 ? points.at(-1) : undefined;
  for (const to of points) {
    if (from) yield [from, to];
    from = to;
  }
}

/** By the winding number, as a canvas fills: a line that crosses itself keeps its middle. */
function isInside(points: readonly Point[], { x, y }: Point): boolean {
  let winding = 0;
  let from = points.at(-1);
  for (const to of points) {
    if (from && from.y <= y !== to.y <= y) {
      const side = (to.x - from.x) * (y - from.y) - (x - from.x) * (to.y - from.y);
      if (from.y <= y && side > 0) winding++;
      if (from.y > y && side < 0) winding--;
    }
    from = to;
  }
  return winding !== 0;
}

function distanceToSide(point: Point, from: Point, to: Point): number {
  const across = to.x - from.x;
  const down = to.y - from.y;
  const length = across * across + down * down;
  const along = ((point.x - from.x) * across + (point.y - from.y) * down) / (length || 1);
  const at = Math.min(1, Math.max(0, along));
  return Math.hypot(point.x - from.x - at * across, point.y - from.y - at * down);
}

/** Whether a line has a point in a box, cutting from it what is past each side in turn. */
function crosses(from: Point, to: Point, { x, y, w, h }: Bounds): boolean {
  let start = 0;
  let end = 1;
  const cut = (origin: number, step: number, low: number, high: number): boolean => {
    if (step === 0) return origin >= low && origin <= high;
    const enter = (low - origin) / step;
    const leave = (high - origin) / step;
    start = Math.max(start, Math.min(enter, leave));
    end = Math.min(end, Math.max(enter, leave));
    return start <= end;
  };
  return cut(from.x, to.x - from.x, x, x + w) && cut(from.y, to.y - from.y, y, y + h);
}
