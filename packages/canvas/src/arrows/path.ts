import type { Point } from "../geometry/bounds";

/** How far a curve's points may leave it, in board pixels: under half a pixel at 400 %. */
const FLATNESS = 0.1;
/** What an elbow's corners are rounded by. */
const ROUND = 12;

/** Where an arrow is drawn. */
export interface ArrowPath {
  /** From its start to its end, joined by straight lines: what is curved is cut fine enough. */
  readonly points: readonly Point[];
  /** The same, unrounded, from each end or bend to the next. */
  readonly spans: readonly (readonly Point[])[];
}

/** Straight from each point to the next. */
export function straight(points: readonly Point[]): ArrowPath {
  return { points, spans: pairs(points) };
}

/** Level and upright from corner to corner, each rounded. */
export function rounded(corners: readonly Point[]): ArrowPath {
  const points = corners.flatMap((corner, index) => {
    const [before, after] = [corners[index - 1], corners[index + 1]];
    if (!before || !after) return [corner];
    const [back, on] = [between(corner, before), between(corner, after)];
    const by = Math.min(ROUND, back / 2, on / 2);
    const from = toward(corner, before, by / (back || 1));
    const to = toward(corner, after, by / (on || 1));
    // A quarter of a circle, to a thousandth.
    const near = 0.5523;
    return flat([from, toward(from, corner, near), toward(to, corner, near), to]);
  });
  return { points, spans: pairs(corners) };
}

/** One curve, which leaves its start and meets its end by the ways given. */
export function bowed(from: Point, leaves: Point, to: Point, meets: Point): ArrowPath {
  const reach = between(from, to) / 2;
  const points = flat([
    from,
    { x: from.x + leaves.x * reach, y: from.y + leaves.y * reach },
    { x: to.x + meets.x * reach, y: to.y + meets.y * reach },
    to,
  ]);
  return { points, spans: [points] };
}

/** A curve through each of these points, with no corner at any. */
export function curved(points: readonly Point[]): ArrowPath {
  const sides = pairs(points);
  // Through a bend it goes the way of the line from the point before to the one after.
  const ways = points.map((_, index) => {
    const [before, after] = [points[index - 1], points[index + 1]];
    if (!before || !after) return null;
    const length = between(before, after) || 1;
    return { x: (after.x - before.x) / length, y: (after.y - before.y) / length };
  });
  const spans = sides.map(([from, to], index) => {
    const third = between(from, to) / 3;
    const [leaves, meets] = [ways[index], ways[index + 1]];
    const out = leaves && { x: from.x + leaves.x * third, y: from.y + leaves.y * third };
    const into = meets && { x: to.x - meets.x * third, y: to.y - meets.y * third };
    return flat([
      from,
      out ?? toward(from, into ?? to, 0.5),
      into ?? toward(to, out ?? from, 0.5),
      to,
    ]);
  });
  return { points: joined(spans), spans };
}

function joined(spans: readonly (readonly Point[])[]): Point[] {
  return spans.flatMap((span, index) => (index === 0 ? span : span.slice(1)));
}

function pairs(points: readonly Point[]): [Point, Point][] {
  return points.flatMap((to, index): [Point, Point][] => {
    const from = points[index - 1];
    return from ? [[from, to]] : [];
  });
}

/** A cubic curve, by its two ends and what pulls it from each, as points close enough to it. */
function flat([a, b, c, d]: readonly [Point, Point, Point, Point]): Point[] {
  const bend = Math.max(
    Math.hypot(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y),
    Math.hypot(b.x - 2 * c.x + d.x, b.y - 2 * c.y + d.y),
  );
  const count = Math.max(1, Math.ceil(Math.sqrt((0.75 * bend) / FLATNESS)));
  return Array.from({ length: count + 1 }, (_, index) => {
    if (index === count) return d;
    const t = index / count;
    const s = 1 - t;
    const [p, q, r, u] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
    return {
      x: p * a.x + q * b.x + r * c.x + u * d.x,
      y: p * a.y + q * b.y + r * c.y + u * d.y,
    };
  });
}

export function between(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function toward(from: Point, to: Point, part: number): Point {
  return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
}

function lengthOf(points: readonly Point[]): number {
  return pairs(points).reduce((length, [from, to]) => length + between(from, to), 0);
}

/** The point a part of the way along, `at` from 0 to 1. */
export function pointAlong(points: readonly Point[], at: number): Point {
  let left = lengthOf(points) * at;
  for (const [from, to] of pairs(points)) {
    const length = between(from, to);
    if (left <= length) return toward(from, to, left / (length || 1));
    left -= length;
  }
  return points.at(-1) ?? { x: 0, y: 0 };
}

/** How far along the nearest point to this one is, from 0 to 1. */
export function nearestAlong(points: readonly Point[], point: Point): number {
  let gone = 0;
  let nearest = { away: Number.POSITIVE_INFINITY, at: 0 };
  for (const [from, to] of pairs(points)) {
    const length = between(from, to);
    const along =
      ((point.x - from.x) * (to.x - from.x) + (point.y - from.y) * (to.y - from.y)) / (length || 1);
    const on = Math.min(length, Math.max(0, along));
    const away = between(point, toward(from, to, on / (length || 1)));
    if (away < nearest.away) nearest = { away, at: gone + on };
    gone += length;
  }
  return gone === 0 ? 0 : nearest.at / gone;
}

/** How wide a head opens on each side of its line. */
const OPENS = Math.PI / 9;

/**
 * The head at the end of a path, as the line that draws it: a wing, the tip, the other wing. `size`
 * is a wing's length, less on a path too short to wear it.
 */
export function headAt(points: readonly Point[], size: number): [Point, Point, Point] | null {
  const tip = points.at(-1);
  const length = lengthOf(points);
  if (!tip || length === 0) return null;
  const wing = Math.min(size, length / 2);
  // Along what of the path it covers, not its last piece alone: a curve's is too short to tell.
  const neck = pointAlong(points, 1 - wing / length);
  const back = Math.atan2(neck.y - tip.y, neck.x - tip.x);
  const at = (angle: number) => ({
    x: tip.x + wing * Math.cos(angle),
    y: tip.y + wing * Math.sin(angle),
  });
  return [at(back - OPENS), tip, at(back + OPENS)];
}
