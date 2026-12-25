import type { Bounds, Point } from "../geometry/bounds";
import { apart, opposite, SIDES, type Side, WAYS } from "./target";

/** A way out of an end: from a point, by a side, `cost` pixels less willingly than another. */
export interface Exit {
  readonly at: Point;
  readonly side: Side;
  readonly cost: number;
}

export interface Stop {
  /** What the arrow leaves straight and goes round; `null` for an end that is free. */
  readonly box: Bounds | null;
  readonly exits: readonly Exit[];
}

/** How far from a box the arrow turns, in board pixels as all that follows; less in a narrow gap. */
const MARGIN = 20;
/** What a corner costs: a path goes that much further to save one. */
const CORNER = 40;
/** At most what leaving by a side that does not look at the other end costs. */
const ASKEW = 120;
/** A line halfway between the ends is worth this part of its length more than another. */
const HALFWAY = 0.01;
/** Of two paths alike, the one that sets off sideways. */
const UPRIGHT = 0.5;
const CLOSE = 0.01;
/** Past this many bends, which no hand places, they are the path. */
const MOST_BENDS = 16;

/** A line of the board a path must follow for a while: a side a person placed. */
interface Rail {
  readonly level: boolean;
  readonly at: number;
}

/**
 * The corners of the shortest path of level and upright lines from an end to the other, their
 * corners counted, that goes round both boxes and follows the lines `bends` makes, in order. A
 * change of the ends too small to matter changes no more than its lengths.
 */
export function elbow(from: Stop, to: Stop, bends: readonly Point[] = []): Point[] {
  if (bends.length > MOST_BENDS) return squared([start(from), ...bends, start(to)]);
  const rails = railsOf(from, bends);
  return (
    search(from, to, rails) ??
    // What it goes round leaves no way through: one over the other, or a line placed in between.
    search({ ...from, box: null }, { ...to, box: null }, rails) ??
    squared([start(from), ...bends, start(to)])
  );
}

function start({ exits }: Stop): Point {
  return exits[0]?.at ?? { x: 0, y: 0 };
}

function railsOf(from: Stop, bends: readonly Point[]): Rail[] {
  const rails: Rail[] = [];
  const add = (level: boolean, { x, y }: Point) => {
    const last = rails.at(-1);
    const rail = { level, at: level ? y : x };
    if (last?.level !== level || Math.abs(last.at - rail.at) > CLOSE) rails.push(rail);
  };
  const [first, ...others] = bends;
  if (!first) return rails;
  if (others.length === 0) {
    const { x, y } = start(from);
    const upright = Math.abs(first.x - x) < Math.abs(first.y - y);
    add(!upright, first);
    add(upright, first);
  }
  let last = first;
  for (const next of others) {
    if (Math.abs(next.x - last.x) > CLOSE) add(true, last);
    if (Math.abs(next.y - last.y) > CLOSE) add(false, next);
    last = next;
  }
  return rails;
}

function search(from: Stop, to: Stop, rails: readonly Rail[]): Point[] | null {
  const [fromPlace, toPlace] = [placeOf(from), placeOf(to)];
  // A box in the other, or over it, is not gone round.
  const boxes = from.box && to.box && SIDES.every((side) => apart(fromPlace, toPlace, side) < 0);
  const fromWall = from.box && !boxes ? wallOf(from.box, toPlace) : null;
  const toWall = to.box && !boxes ? wallOf(to.box, fromPlace) : null;
  const walls = [fromWall, toWall].filter((wall) => wall !== null);
  const setOff = from.exits.map((exit) => stepOut(exit, fromWall, fromPlace, toPlace, rails));
  const reach = to.exits.map((exit) => stepOut(exit, toWall, toPlace, fromPlace, rails));

  const across = halfway(fromPlace.x, fromPlace.w, toPlace.x, toPlace.w);
  const down = halfway(fromPlace.y, fromPlace.h, toPlace.y, toPlace.h);
  const xs = [across, ...walls.flatMap(({ x, w }) => [x, x + w])];
  const ys = [down, ...walls.flatMap(({ y, h }) => [y, y + h])];
  for (const { at } of [...setOff, ...reach]) {
    xs.push(at.x);
    ys.push(at.y);
  }
  for (const { level, at } of rails) (level ? ys : xs).push(at);
  const columns = [...new Set(xs)].sort((a, b) => a - b);
  const rows = [...new Set(ys)].sort((a, b) => a - b);

  // A state is a crossing, the way it is gone through, and how many rails were followed so far.
  const stages = rails.length + 1;
  const count = columns.length * rows.length * 4 * stages;
  const costs = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
  const before = new Int32Array(count).fill(-1);
  const stateAt = (column: number, row: number, way: Side, stage: number) =>
    ((row * columns.length + column) * 4 + way) * stages + stage;
  const queue: number[] = [];
  const visit = (state: number, cost: number, previous: number) => {
    if (cost >= (costs[state] ?? 0) - 1e-6) return;
    costs[state] = cost;
    before[state] = previous;
    queue.push(state);
  };
  const onRail = (stage: number, way: Side, at: number) => {
    const rail = rails[stage];
    return rail !== undefined && rail.level === (way % 2 === 0) && rail.at === at;
  };

  for (const { at, side, cost } of setOff) {
    const stage = onRail(0, side, side % 2 === 0 ? at.y : at.x) ? 1 : 0;
    const bias = side % 2 === 0 ? 0 : UPRIGHT;
    visit(stateAt(columns.indexOf(at.x), rows.indexOf(at.y), side, stage), cost + bias, -1);
  }
  let best = { cost: Number.POSITIVE_INFINITY, state: -1, exit: to.exits[0] };
  const ends = reach.map((end, index) => {
    const way = opposite(end.side);
    const last = onRail(rails.length - 1, way, way % 2 === 0 ? end.at.y : end.at.x);
    const exit = to.exits[index];
    return {
      ...end,
      way,
      last,
      exit,
      column: columns.indexOf(end.at.x),
      row: rows.indexOf(end.at.y),
    };
  });
  for (let head = 0; head < queue.length; head++) {
    const state = queue[head] ?? 0;
    const cost = costs[state] ?? 0;
    if (cost >= best.cost) continue;
    const stage = state % stages;
    const way = (Math.floor(state / stages) % 4) as Side;
    const crossing = Math.floor(state / stages / 4);
    const column = crossing % columns.length;
    const row = Math.floor(crossing / columns.length);
    for (const end of ends) {
      if (end.column !== column || end.row !== row || end.side === way) continue;
      if (stage < rails.length - (end.last ? 1 : 0)) continue;
      const total = cost + end.cost + (end.way === way ? 0 : CORNER);
      if (total < best.cost - 1e-6) best = { cost: total, state, exit: end.exit };
    }
    const x = columns[column] ?? 0;
    const y = rows[row] ?? 0;
    for (const next of SIDES) {
      if (next === opposite(way)) continue;
      const nextColumn = column + WAYS[next].x;
      const nextRow = row + WAYS[next].y;
      const toX = columns[nextColumn];
      const toY = rows[nextRow];
      if (toX === undefined || toY === undefined) continue;
      if (walls.some((wall) => runsInto(wall, x, y, toX, toY))) continue;
      const level = next % 2 === 0;
      const length = Math.abs(toX - x) + Math.abs(toY - y);
      const dear = (level ? y === down : x === across) ? 1 : 1 + HALFWAY;
      const followed = onRail(stage, next, level ? y : x) ? 1 : 0;
      const total = cost + length * dear + (next === way ? 0 : CORNER);
      visit(stateAt(nextColumn, nextRow, next, stage + followed), total, state);
    }
  }
  if (best.state === -1 || !best.exit) return null;

  const path = [best.exit.at];
  let state = best.state;
  for (; ; state = before[state] ?? -1) {
    const crossing = Math.floor(state / stages / 4);
    path.push({
      x: columns[crossing % columns.length] ?? 0,
      y: rows[Math.floor(crossing / columns.length)] ?? 0,
    });
    if (before[state] === -1) break;
  }
  const side = Math.floor(state / stages) % 4;
  const last = path.at(-1);
  const left = setOff.findIndex((exit) => exit.side === side && same(exit.at, last));
  const exit = from.exits[left];
  if (exit) path.push(exit.at);
  return cornersOf(path.reverse());
}

/** The box about an end: a free one's is the point itself. */
function placeOf({ box, exits }: Stop): Bounds {
  return box ?? { ...(exits[0]?.at ?? { x: 0, y: 0 }), w: 0, h: 0 };
}

/** The line round a box the path turns on, which leaves the other end out. */
function wallOf(box: Bounds, other: Bounds): Bounds {
  const [right, bottom, left, top] = SIDES.map((side) => {
    const gap = apart(box, other, side);
    return gap < 0 ? MARGIN : Math.min(MARGIN, gap / 2);
  }) as [number, number, number, number];
  return { x: box.x - left, y: box.y - top, w: box.w + left + right, h: box.h + top + bottom };
}

/** Where an exit meets the line round its box, and what it costs to get there. */
function stepOut(
  { at, side, cost }: Exit,
  wall: Bounds | null,
  place: Bounds,
  other: Bounds,
  rails: readonly Rail[],
): Exit {
  if (!wall) return { at, side, cost };
  // One already past the line, in a gap narrower than it leaves, stays where it is.
  const out =
    side === 0
      ? { x: Math.max(at.x, wall.x + wall.w), y: at.y }
      : side === 1
        ? { x: at.x, y: Math.max(at.y, wall.y + wall.h) }
        : side === 2
          ? { x: Math.min(at.x, wall.x), y: at.y }
          : { x: at.x, y: Math.min(at.y, wall.y) };
  const length = Math.abs(out.x - at.x) + Math.abs(out.y - at.y);
  // With lines placed by hand, it is to them that the arrow goes.
  if (rails.length > 0) return { at: out, side, cost: cost + length };
  const widest = Math.max(...SIDES.map((one) => apart(place, other, one)));
  const askew = Math.min(ASKEW, widest - apart(place, other, side));
  return { at: out, side, cost: cost + length + askew };
}

/** The middle of the gap between two spans, or of what they share. */
function halfway(from: number, length: number, to: number, other: number): number {
  return (Math.max(from, to) + Math.min(from + length, to + other)) / 2;
}

function runsInto({ x, y, w, h }: Bounds, fromX: number, fromY: number, toX: number, toY: number) {
  return (
    Math.max(fromX, toX) > x + CLOSE &&
    Math.min(fromX, toX) < x + w - CLOSE &&
    Math.max(fromY, toY) > y + CLOSE &&
    Math.min(fromY, toY) < y + h - CLOSE
  );
}

function same(a: Point, b: Point | undefined): boolean {
  return a.x === b?.x && a.y === b.y;
}

/** The two ends of a path and where it turns. */
function cornersOf(path: readonly Point[]): Point[] {
  const corners: Point[] = [];
  for (const point of path) {
    const [before, last] = [corners.at(-2), corners.at(-1)];
    if (last && Math.hypot(point.x - last.x, point.y - last.y) < CLOSE) continue;
    const goesOn =
      before &&
      last &&
      (Math.abs(before.x - last.x) + Math.abs(last.x - point.x) < CLOSE ||
        Math.abs(before.y - last.y) + Math.abs(last.y - point.y) < CLOSE);
    if (goesOn) corners.pop();
    corners.push(point);
  }
  const [only] = corners;
  return only && corners.length === 1 ? [only, only] : corners;
}

/** A path through these points, a corner added wherever one goes to the next aslant. */
function squared(points: readonly Point[]): Point[] {
  return cornersOf(
    points.flatMap((point, index) => {
      const last = points[index - 1];
      return last ? [{ x: point.x, y: last.y }, point] : [point];
    }),
  );
}
