import { type Bounds, overlaps } from "../geometry/bounds";
import type { Guide } from "../render/interaction";
import { type Axis, across, boxOver, middle, pointAt, type Span, spanOf } from "./axis";
import type { Targets } from "./targets";

/** Things that overlap along the row, as one: only what is empty between two of them is a gap. */
interface Run extends Span {
  readonly first: Bounds;
  readonly last: Bounds;
}

/** What stands beside a box, in order: before it, and after it. */
interface Row {
  readonly before: readonly Run[];
  readonly after: readonly Run[];
}

/** Two gaps a rounding apart are the same one. */
const SAME = 1;
/** Half the bar at each end of a gap's guide, in CSS pixels. */
const BAR = 4;

function rowOf(box: Bounds, axis: Axis, targets: Targets): Row {
  const aside = across(axis);
  const { from, to } = spanOf(box, aside);
  const band = boxOver(axis, spanOf(targets.view, axis), { from, to });
  const beside = targets
    .near(band, box)
    .filter((one) => {
      const span = spanOf(one, aside);
      return span.from < to && from < span.to && !overlaps(one, box);
    })
    .sort((a, b) => a[axis] - b[axis]);
  const at = middle(spanOf(box, axis));
  const isBefore = (one: Bounds) => middle(spanOf(one, axis)) < at;
  return {
    before: runsOf(beside.filter(isBefore), axis),
    after: runsOf(
      beside.filter((one) => !isBefore(one)),
      axis,
    ),
  };
}

function runsOf(boxes: readonly Bounds[], axis: Axis): Run[] {
  const runs: Run[] = [];
  for (const box of boxes) {
    const { from, to } = spanOf(box, axis);
    const run = runs.at(-1);
    if (!run || from > run.to) runs.push({ from, to, first: box, last: box });
    else if (to > run.to) runs[runs.length - 1] = { ...run, to, last: box };
  }
  return runs;
}

/** The gaps between each run and the next. */
function gapsOf(runs: readonly Run[]): { size: number; left: Run; right: Run }[] {
  return runs.flatMap((right, at) => {
    const left = runs[at - 1];
    return left ? { size: right.from - left.to, left, right } : [];
  });
}

/** How far a box that moves whole is from standing as far from its neighbours as others do. */
export function* gapPulls(box: Bounds, axis: Axis, targets: Targets): Generator<number> {
  const { before, after } = rowOf(box, axis, targets);
  const { from, to } = spanOf(box, axis);
  const [left, right] = [before.at(-1), after[0]];
  if (left && right) yield Math.round((left.to + right.from - (to - from)) / 2) - from;
  for (const { size } of [...gapsOf(before), ...gapsOf(after)]) {
    if (left) yield Math.round(left.to + size) - from;
    if (right) yield Math.round(right.from - size - (to - from)) - from;
  }
}

/** As `gapPulls`, for one side of a box, at `hand`; `fixed`, the other side stays where it is. */
export function* sideGapPulls(
  hand: number,
  fixed: boolean,
  box: Bounds,
  axis: Axis,
  targets: Targets,
): Generator<number> {
  const { before, after } = rowOf(box, axis, targets);
  const { from, to } = spanOf(box, axis);
  const [left, right] = [before.at(-1), after[0]];
  const isEnd = Math.abs(hand - to) <= Math.abs(hand - from);
  const sizes = [...gapsOf(before), ...gapsOf(after)].map(({ size }) => size);
  if (fixed && isEnd && left) sizes.push(from - left.to);
  if (fixed && !isEnd && right) sizes.push(right.from - to);
  for (const size of sizes) {
    if (size <= 0) continue;
    if (isEnd && right) yield Math.round(right.from - size) - hand;
    if (!isEnd && left) yield Math.round(left.to + size) - hand;
  }
}

/** A measure over each gap of the row that is the size of one beside the box. */
export function gapGuides(box: Bounds, axis: Axis, targets: Targets, zoom: number): Guide[] {
  const { before, after } = rowOf(box, axis, targets);
  const own: Run = { ...spanOf(box, axis), first: box, last: box };
  const gaps = gapsOf([...before, own, ...after]).filter(({ size }) => size > 0);
  const beside = gaps.filter(({ left, right }) => left === own || right === own);
  const shown = gaps.filter((gap) =>
    beside.some(
      ({ size }) =>
        Math.abs(gap.size - size) <= SAME &&
        gaps.filter((other) => Math.abs(other.size - size) <= SAME).length > 1,
    ),
  );
  const aside = across(axis);
  return shown.flatMap(({ left, right }) => {
    // All three meet the row, so there is a height they share.
    const spans = [left.last, right.first, box].map((one) => spanOf(one, aside));
    const at = middle({
      from: Math.max(...spans.map(({ from }) => from)),
      to: Math.min(...spans.map(({ to }) => to)),
    });
    const bar = (along: number): Guide => ({
      from: pointAt(axis, along, at - BAR / zoom),
      to: pointAt(axis, along, at + BAR / zoom),
    });
    return [
      { from: pointAt(axis, left.to, at), to: pointAt(axis, right.from, at) },
      bar(left.to),
      bar(right.from),
    ];
  });
}
