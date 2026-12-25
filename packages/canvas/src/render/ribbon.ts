import { type Bounds, enclosing, middleOf, type Point } from "../geometry/bounds";

/** Triangles to be drawn, each point with how opaque it is, from 0 to 1. */
export interface Triangles {
  /** `x` then `y` of each point. */
  readonly points: number[];
  readonly alphas: number[];
  /** The points of each triangle, three by three. */
  readonly corners: number[];
}

/** A point of a line's middle, and half the line's width there. */
interface Spot extends Point {
  readonly r: number;
}

/** What a bend or an end may leave its circle by, in pixels of the device. */
const FLATNESS = 0.25;
/** Under this turn, in radians, a bend needs no corner of its own. */
const STRAIGHT = 0.2;
/** A corner is kept from running further than this many times its edge. */
const MITER = 4;

export function noTriangles(): Triangles {
  return { points: [], alphas: [], corners: [] };
}

/**
 * Adds a line, round at its ends and its bends, `density` device pixels to a pixel of the board. Its
 * edges fade over one device pixel, which keeps them smooth without a multisampled view, and one
 * thinner than that pixel is as faint as it is thin.
 *
 * It is one band, from one cut across the line to the next: the cut slides along the line, and turns
 * about each bend and each end.
 */
export function addLine(
  to: Triangles,
  line: readonly Spot[],
  closed: boolean,
  density: number,
  opacity = 1,
): void {
  const pixel = 1 / density;
  const path = spaced(line, closed, pixel / 2);
  const [first] = path;
  if (!first) return;
  const ways = path.flatMap((from, at) => {
    const next = path[at + 1] ?? (closed ? first : undefined);
    return next && path.length > 1 ? [Math.atan2(next.y - from.y, next.x - from.x)] : [];
  });
  let cuts = 0;
  const cut = ({ x, y, r }: Spot, way: number) => {
    const [across, down] = [-Math.sin(way), Math.cos(way)];
    const wide = r * density;
    const alpha = opacity * (wide < 0.5 ? (2 * wide) / (wide + 0.5) : 1);
    const sides = [r + pixel / 2, Math.max(0, r - pixel / 2)] as const;
    const start = to.alphas.length;
    for (const [side, by] of [-sides[0], -sides[1], sides[1], sides[0]].entries()) {
      to.points.push(x + across * by, y + down * by);
      to.alphas.push(side === 0 || side === 3 ? 0 : alpha);
    }
    if (cuts++ === 0) return;
    for (let side = start; side < start + 3; side++) {
      to.corners.push(side - 4, side - 3, side + 1, side - 4, side + 1, side);
    }
  };
  const turn = (spot: Spot, from: number, by: number) => {
    const steps = Math.max(1, Math.ceil(Math.abs(by) / stepOf(spot.r * density)));
    for (let step = 0; step <= steps; step++) cut(spot, from + (by * step) / steps);
  };
  const begins = ways[0] ?? 0;
  if (!closed) turn(first, begins - Math.PI, Math.PI);
  for (const [at, spot] of path.entries()) {
    const [came, goes] = [ways[at - 1], ways[at]];
    if (came === undefined || goes === undefined) continue;
    bend(spot, came, goes);
  }
  const last = path.at(-1) ?? first;
  const ends = ways.at(-1) ?? 0;
  if (closed) {
    bend(first, ends, begins);
    // The band began at the first bend of the line: it comes back to it.
    const second = path[1];
    if (second && ways[1] !== undefined) bend(second, begins, ways[1]);
  } else turn(last, ends, Math.PI);

  function bend(spot: Spot, came: number, goes: number): void {
    const by = Math.atan2(Math.sin(goes - came), Math.cos(goes - came));
    if (Math.abs(by) < STRAIGHT) cut(spot, came + by / 2);
    else turn(spot, came, by);
  }
}

/** Adds the inside of a convex outline, its edge fading over one device pixel. */
export function addInside(to: Triangles, outline: readonly Point[], density: number): void {
  const path = spaced(outline, true, 0.5 / density);
  if (path.length < 3) return;
  const box = enclosing(path.map(({ x, y }) => ({ x, y, w: 0, h: 0 }))) ?? {
    x: 0,
    y: 0,
    w: 0,
    h: 0,
  };
  const middle = middleOf(box);
  const reach = Math.min(box.w, box.h) / 2;
  const out = 0.5 / density;
  const start = to.alphas.length;
  for (const [at, { x, y }] of path.entries()) {
    const before = path.at(at - 1) ?? middle;
    const after = path[(at + 1) % path.length] ?? middle;
    const [came, goes] = [
      Math.atan2(y - before.y, x - before.x),
      Math.atan2(after.y - y, after.x - x),
    ];
    const half = Math.atan2(Math.sin(goes - came), Math.cos(goes - came)) / 2;
    // Outwards whichever way the outline goes round.
    const way = came + half - Math.PI / 2;
    const [across, down] = [Math.cos(way), Math.sin(way)];
    const side = Math.sign(across * (x - middle.x) + down * (y - middle.y)) || 1;
    const by = side * Math.min(MITER, 1 / Math.max(1e-6, Math.cos(half)));
    const into = by * Math.min(out, reach / 2);
    to.points.push(x - across * into, y - down * into, x + across * by * out, y + down * by * out);
    to.alphas.push(1, 0);
    const [inner, next] = [start + 2 * at, start + 2 * ((at + 1) % path.length)];
    to.corners.push(inner, inner + 1, next + 1, inner, next + 1, next);
    if (at > 1) to.corners.push(start, inner - 2, inner);
  }
}

/** The parts of a line, `on` long then `off` apart. */
export function dashed(line: readonly Point[], on: number, off: number): Point[][] {
  const parts: Point[][] = [];
  let part: Point[] | null = null;
  let left = on;
  for (const [at, to] of line.entries()) {
    const from = line[at - 1];
    if (!from) {
      part = [to];
      continue;
    }
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    let gone = 0;
    while (length - gone > left) {
      gone += left;
      const point = {
        x: from.x + ((to.x - from.x) * gone) / length,
        y: from.y + ((to.y - from.y) * gone) / length,
      };
      if (part) parts.push([...part, point]);
      part = part ? null : [point];
      left = part ? on : off;
    }
    left -= length - gone;
    part?.push(to);
  }
  if (part) parts.push(part);
  return parts;
}

/** The parts of a line that are out of a box. */
export function outside(line: readonly Point[], { x, y, w, h }: Bounds): Point[][] {
  const parts: Point[][] = [];
  let part: Point[] = [];
  const end = () => {
    if (part.length > 1) parts.push(part);
    part = [];
  };
  for (const [at, to] of line.entries()) {
    const from = line[at - 1];
    if (!from) continue;
    // The part of this side that is in the box, from 0 to 1.
    let [enters, leaves] = [0, 1];
    for (const [origin, step, low, high] of [
      [from.x, to.x - from.x, x, x + w],
      [from.y, to.y - from.y, y, y + h],
    ] as const) {
      if (step === 0) {
        if (origin <= low || origin >= high) leaves = -1;
        continue;
      }
      const [one, other] = [(low - origin) / step, (high - origin) / step];
      enters = Math.max(enters, Math.min(one, other));
      leaves = Math.min(leaves, Math.max(one, other));
    }
    const along = (part: number) => ({
      x: from.x + (to.x - from.x) * part,
      y: from.y + (to.y - from.y) * part,
    });
    if (part.length === 0) part = [from];
    if (enters >= leaves) {
      part.push(to);
      continue;
    }
    if (enters > 0) part.push(along(enters));
    end();
    if (leaves < 1) part = [along(leaves), to];
  }
  end();
  return parts;
}

/** Points nearer the last one than `least` left out, but for the ends. */
function spaced<P extends Point>(line: readonly P[], closed: boolean, least: number): P[] {
  const kept: P[] = [];
  const isNear = (a: P | undefined, b: P | undefined) =>
    a !== undefined && b !== undefined && Math.hypot(a.x - b.x, a.y - b.y) < least;
  for (const point of line) if (!isNear(kept.at(-1), point)) kept.push(point);
  const last = line.at(-1);
  if (closed) {
    while (kept.length > 1 && isNear(kept[0], kept.at(-1))) kept.pop();
  } else if (last && kept.length > 1 && kept.at(-1) !== last) kept[kept.length - 1] = last;
  return kept;
}

/** The angle one side of a circle covers, its radius in device pixels. */
function stepOf(radius: number): number {
  return radius <= FLATNESS ? Math.PI : 2 * Math.acos(1 - FLATNESS / radius);
}
