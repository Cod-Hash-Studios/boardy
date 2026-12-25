import type { Bounds } from "../geometry/bounds";
import type { Guide } from "../render/interaction";
import { type Axis, across, boxOver, middle, pointAt, spanOf } from "./axis";
import type { Targets } from "./targets";

/** A line of the box in hand, across an axis, and which lines of the others it lines up with. */
export interface Line {
  readonly at: number;
  readonly sides: boolean;
  readonly middles: boolean;
}

/** A middle may lie on half a pixel, where nothing is brought: it is met within that half. */
const HALF = 0.5;
const SAME = 0.01;

/** The lines of a box that moves whole: sides go with sides, and its middle with middles. */
export function linesOf(box: Bounds, axis: Axis): Line[] {
  const span = spanOf(box, axis);
  return [
    { at: span.from, sides: true, middles: false },
    { at: middle(span), sides: false, middles: true },
    { at: span.to, sides: true, middles: false },
  ];
}

/**
 * How far each line of the others is from one of these, within reach. To a middle, the way brings
 * `base` onto a whole pixel; to a side it is exact, or two boxes would not touch the same line.
 */
export function* linePulls(
  lines: readonly Line[],
  base: number,
  box: Bounds,
  axis: Axis,
  targets: Targets,
): Generator<number> {
  for (const line of lines) {
    for (const target of along(line, targets.reach, box, axis, targets)) {
      const span = spanOf(target, axis);
      if (line.sides) {
        yield span.from - line.at;
        yield span.to - line.at;
      }
      if (line.middles) yield Math.round(base + middle(span) - line.at) - base;
    }
  }
}

/** One guide for each line that others share, from the first of them to the last. */
export function lineGuides(
  lines: readonly Line[],
  box: Bounds,
  axis: Axis,
  targets: Targets,
): Guide[] {
  const guides: Guide[] = [];
  const aside = across(axis);
  for (const line of lines) {
    let { from, to } = spanOf(box, aside);
    let shared = false;
    for (const target of along(line, HALF, box, axis, targets)) {
      const span = spanOf(target, axis);
      const side = Math.min(Math.abs(span.from - line.at), Math.abs(span.to - line.at)) <= SAME;
      const onMiddle = Math.abs(middle(span) - line.at) <= HALF;
      if (!(line.sides && side) && !(line.middles && onMiddle)) continue;
      const other = spanOf(target, aside);
      from = Math.min(from, other.from);
      to = Math.max(to, other.to);
      shared = true;
    }
    if (shared) guides.push({ from: pointAt(axis, line.at, from), to: pointAt(axis, line.at, to) });
  }
  return guides;
}

/** What stands on a line, or within `slack` of it; a line out of sight has nothing on it. */
function along(line: Line, slack: number, box: Bounds, axis: Axis, targets: Targets): Bounds[] {
  const view = spanOf(targets.view, axis);
  if (line.at < view.from - slack || line.at > view.to + slack) return [];
  const strip = { from: line.at - slack, to: line.at + slack };
  return targets.near(boxOver(axis, strip, spanOf(targets.view, across(axis))), box);
}
