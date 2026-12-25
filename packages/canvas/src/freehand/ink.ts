import type { Point } from "../geometry/bounds";
import { Geometry } from "../geometry/geometry";
import type { BoardItem, Stroke } from "../model/board-item";
import { thicknessOf } from "../shapes/line-width";

/** How far the points of a curve may leave it, in board pixels, or in widths of a wide line. */
const FLATNESS = 0.1;
const FLATNESS_OF_WIDE = 0.02;
/** How wide a pencil is, in widths of its line. */
const PENCIL = 4.25;
/** How much of its width a line loses where the hand goes twice its speed, or gains where it stops. */
const PLAY = 0.35;
/** Over how many of its widths a line comes to another one. */
const EASE = 6;

/** A point of the middle of a stroke, and half its width there. */
export interface Ink extends Point {
  readonly r: number;
}

/** What the ink of a stroke is told by. */
type Drawn = Pick<Stroke, "points" | "pressures" | "width" | "unit">;

/**
 * A stroke as it is drawn: a smooth line through its points, wider where it was pressed harder.
 * Placed from the stroke's `x` and `y`, so a move changes none of it.
 */
export function inkOf(stroke: Drawn): Ink[] {
  const { points } = stroke;
  const [first] = points;
  if (!first) return [];
  const width = thicknessOf(stroke);
  const flatness = Math.max(FLATNESS, width * FLATNESS_OF_WIDE);
  const times = stroke.pressures?.map(pencilUnder) ?? timesBySpeed(points, width);
  const radii = times.map((many) => (many * width) / 2);
  const ink: Ink[] = [{ ...first, r: radii[0] ?? 0 }];
  for (let at = 1; at < points.length; at++) {
    const was = ink.at(-1)?.r ?? 0;
    const now = radii[at] ?? was;
    const curve = curveTo(points, at, flatness);
    for (const [step, point] of curve.entries()) {
      ink.push({ ...point, r: was + ((now - was) * (step + 1)) / curve.length });
    }
  }
  return ink;
}

/** How hard a hand nothing tells the pressure of is taken to press at each point: by its speed. */
export function pressuresBySpeed({ points, ...line }: Omit<Drawn, "pressures">): number[] {
  return timesBySpeed(points, thicknessOf(line)).map(pressureFor);
}

/**
 * How many times its width a stroke is drawn at each point where nothing tells its pressure, the
 * slower the hand went the more. Its points are the hand's at equal times, so how far apart two are
 * is its speed. The whole is as wide as its mean speed says, which is how boards look, and a part of
 * it a little more or less, read against the mean so far.
 */
function timesBySpeed(points: readonly Point[], width: number): number[] {
  const gaps = points.map((to, at) => {
    const from = points[at - 1] ?? to;
    return Math.hypot(to.x - from.x, to.y - from.y);
  });
  const mean = gaps.reduce((sum, gap) => sum + gap, 0) / Math.max(1, points.length - 1);
  const wide = pencilUnder(1 - Math.min(1, mean / (PENCIL * width)));
  let gone = 0;
  let share = 1;
  return gaps.map((gap, at) => {
    gone += gap;
    // The last came before its time, and says nothing of the speed.
    if (gap > 0 && at < points.length - 1) {
      const speed = Math.min(2, (gap * at) / gone);
      share += (1 + PLAY * (1 - speed) - share) * (1 - Math.exp(-gap / (EASE * width)));
    }
    return share * wide;
  });
}

/** How many times its line's width a pencil draws under a pressure: as boards look. */
function pencilUnder(pressure: number): number {
  return 2 * PENCIL * Math.sin(((0.2 + 0.6 * pressure) * Math.PI) / 2);
}

/** The pressure a pencil draws so wide under. */
function pressureFor(times: number): number {
  const eased = (2 * Math.asin(Math.min(1, times / (2 * PENCIL)))) / Math.PI;
  return Math.min(1, Math.max(0, (eased - 0.2) / 0.6));
}

/** The most a pencil draws, in widths of its line. */
export const WIDEST_PENCIL = (1 + PLAY) * pencilUnder(1);

/** What a stroke is held, pressed and outlined by: the middle of its line, as smooth as it is drawn. */
export function strokeOutline(item: BoardItem): Geometry | null {
  if (item.typeName !== "object" || item.kind !== "draw") return null;
  const ink = inkOf(item);
  return Geometry.line(
    ink.map(({ x, y }) => ({ x: item.x + x, y: item.y + y })),
    ink.reduce((widest, { r }) => Math.max(widest, r), 0),
  );
}

/** The smooth line through these points, from the one before `at`, left out, to that one. */
export function curveTo(points: readonly Point[], at: number, flatness: number): Point[] {
  const to = points[at];
  const from = points[at - 1];
  if (!from || !to) return [];
  const leave = pull(from, points[at - 2] ?? from, to, to);
  const reach = pull(to, points[at + 1] ?? to, from, from);
  const bend = Math.max(
    Math.hypot(from.x - 2 * leave.x + reach.x, from.y - 2 * leave.y + reach.y),
    Math.hypot(leave.x - 2 * reach.x + to.x, leave.y - 2 * reach.y + to.y),
  );
  const count = Math.max(1, Math.ceil(Math.sqrt((0.75 * bend) / flatness)));
  return Array.from({ length: count }, (_, step) => {
    const t = (step + 1) / count;
    if (t === 1) return { x: to.x, y: to.y };
    const [a, b, c, d] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
    return {
      x: a * from.x + b * leave.x + c * reach.x + d * to.x,
      y: a * from.y + b * leave.y + c * reach.y + d * to.y,
    };
  });
}

/**
 * The Bézier handle of a point toward one of its neighbours, along the way between the two. No
 * longer than a third of the side it bends: past a long side, a short one would loop.
 */
function pull(point: Point, behind: Point, ahead: Point, side: Point): Point {
  const x = ahead.x - behind.x;
  const y = ahead.y - behind.y;
  const length = Math.hypot(x, y);
  if (length === 0) return point;
  const most = Math.hypot(side.x - point.x, side.y - point.y);
  const part = Math.min(length / 2, most) / 3 / length;
  return { x: point.x + x * part, y: point.y + y * part };
}
