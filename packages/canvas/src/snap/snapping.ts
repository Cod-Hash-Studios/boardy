import type { Bounds, Point } from "../geometry/bounds";
import { isLine } from "../model/board-item";
import type { Editor } from "../tools/editor";
import type { ResizeGrip } from "../tools/grips";
import type { Adjusted, Constraint, Hold } from "../tools/tool";
import { AXES, type Axis, shifted, spanOf } from "./axis";
import { gapGuides, gapPulls, sideGapPulls } from "./gaps";
import { type Line, lineGuides, linePulls, linesOf } from "./lines";
import { Targets } from "./targets";

/** How near a line pulls, in CSS pixels, whatever the zoom. */
const PULL = 6;

/**
 * Snapping: what is moved, resized or drawn lines up with the sides and the middles of what is in
 * sight, and stands as far from its neighbours as they do from each other. ⌘ lets go of it.
 */
export const snapping: Constraint = ({ kind, ids, grip }, editor) => {
  const targets = new Targets(editor, editor.board.withHeld(ids), PULL);
  if (kind === "move") return moving(editor, targets);
  if (kind === "point") return pointing(editor, ids, targets);
  const start = editor.interaction.selection;
  // A turned box has no side along the board's own lines.
  return start && grip && start.angle === 0 ? resizing(editor, start.box, grip, targets) : null;
};

function moving(editor: Editor, inSight: Targets): Hold {
  return {
    adjust(delta, boxAt, { command, shift }) {
      if (command) return null;
      const targets = inSight.look();
      let way = delta;
      const snapped: Axis[] = [];
      for (const axis of AXES) {
        // With Shift it goes straight: nothing pulls it off its way.
        if (shift && delta[axis] === 0) continue;
        const box = boxAt(way);
        const by = nearest(targets.reach, [
          linePulls(linesOf(box, axis), box[axis], box, axis, targets),
          gapPulls(box, axis, targets),
        ]);
        if (by === null) continue;
        snapped.push(axis);
        if (by !== 0) way = shifted(way, axis, by);
      }
      const box = boxAt(way);
      const guides = snapped.flatMap((axis) => [
        ...lineGuides(linesOf(box, axis), box, axis, targets),
        ...gapGuides(box, axis, targets, editor.camera.zoom),
      ]);
      return { delta: way, guides };
    },
  };
}

/** One point in hand: the corner of what is being drawn. The end of a line goes where it is put. */
function pointing(editor: Editor, ids: ReadonlySet<string>, inSight: Targets): Hold {
  return {
    adjust(delta, boxAt, { command, shift }) {
      const drawn = editor.board.items(ids);
      if (command || shift || drawn.length === 0 || drawn.some(isLine)) return null;
      const targets = inSight.look();
      let way = delta;
      for (const axis of AXES) {
        const box = boxAt(way);
        const lines = [handLine(box[axis])];
        const by = nearest(targets.reach, [linePulls(lines, box[axis], box, axis, targets)]);
        if (by) way = shifted(way, axis, by);
      }
      const box = boxAt(way);
      const guides = AXES.flatMap((axis) => lineGuides([handLine(box[axis])], box, axis, targets));
      return { delta: way, guides };
    },
  };
}

function resizing(editor: Editor, start: Bounds, grip: ResizeGrip, inSight: Targets): Hold {
  const corner = {
    x: start.x + (start.w * (1 + grip.x)) / 2,
    y: start.y + (start.h * (1 + grip.y)) / 2,
  };
  const axes = AXES.filter((axis) => grip[axis] !== 0);

  /** The way that brings the side in hand to a place, the other one following a kept proportion. */
  function wayTo(axis: Axis, at: number, from: Point, keeps: boolean): Point {
    if (!keeps) return shifted(from, axis, at - corner[axis] - from[axis]);
    const { w, h } = start;
    const grown = ((at - corner[axis]) * grip[axis]) / (axis === "x" ? w : h);
    return { x: grip.x * w * grown, y: grip.y * h * grown };
  }

  return {
    adjust(delta, boxAt, { command, alt }): Adjusted | null {
      if (command) return null;
      const targets = inSight.look();
      const keeps = axes.length === 2 && keepsProportion(start, boxAt);
      let way = delta;
      let best = Number.POSITIVE_INFINITY;
      const snapped = new Set<Axis>();
      for (const axis of axes) {
        const from = keeps ? delta : way;
        const box = boxAt(from);
        const span = spanOf(box, axis);
        const hand = keeps ? (grip[axis] > 0 ? span.to : span.from) : corner[axis] + from[axis];
        const by = nearest(targets.reach, [
          linePulls([handLine(hand)], hand, box, axis, targets),
          sideGapPulls(hand, !alt, box, axis, targets),
        ]);
        // Both sides of a kept proportion go together, to the nearer line of the two.
        if (by === null || (keeps && Math.abs(by) >= best)) continue;
        const next = by === 0 && !keeps ? from : wayTo(axis, hand + by, from, keeps);
        const reached = spanOf(boxAt(next), axis);
        // Held back by a limit, a side does not reach the line. `boxAt` answers whole sizes.
        const off = Math.min(Math.abs(reached.from - hand - by), Math.abs(reached.to - hand - by));
        if (off > 1) continue;
        best = Math.abs(by);
        way = next;
        snapped.add(axis);
      }
      if (snapped.size === 0) return null;
      const box = boxAt(way);
      const shown = keeps ? axes : [...snapped];
      const guides = shown.flatMap((axis) => [
        ...lineGuides([handLine(corner[axis] + way[axis])], box, axis, targets),
        ...(snapped.has(axis) ? gapGuides(box, axis, targets, editor.camera.zoom) : []),
      ]);
      return { delta: way, guides };
    },
  };
}

function handLine(at: number): Line {
  return { at, sides: true, middles: true };
}

/** Whether a corner's height follows its width; tried both ways, as a limit may stop one. */
function keepsProportion({ w, h }: Bounds, boxAt: (delta: Point) => Bounds): boolean {
  const still = boxAt({ x: 0, y: 0 }).h;
  return [w + h, -w - h].some((x) => boxAt({ x, y: 0 }).h !== still);
}

/** The shortest of these within reach. */
function nearest(reach: number, pulls: readonly Iterable<number>[]): number | null {
  let best: number | null = null;
  for (const some of pulls) {
    for (const by of some) {
      if (Math.abs(by) > reach || (best !== null && Math.abs(by) >= Math.abs(best))) continue;
      best = by;
    }
  }
  return best;
}
