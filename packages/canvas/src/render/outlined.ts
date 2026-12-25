import { type Bounds, overlaps } from "../geometry/bounds";
import { Geometry } from "../geometry/geometry";

/** Past this many in view, outlines run together, and a zoom would lay each again every frame. */
export const MAX_OUTLINED = 200;

/** What says a selection in view: an outline of each, or past `MAX_OUTLINED` one frame about all. */
export function outlined(selected: readonly Geometry[], seen: Bounds): readonly Geometry[] {
  const inView = selected.filter(({ bounds }) => meets(bounds, seen));
  if (inView.length <= MAX_OUTLINED) return inView;
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { bounds } of selected) {
    left = Math.min(left, bounds.x);
    top = Math.min(top, bounds.y);
    right = Math.max(right, bounds.x + bounds.w);
    bottom = Math.max(bottom, bounds.y + bounds.h);
  }
  return [Geometry.rectangle({ x: left, y: top, w: right - left, h: bottom - top }, false)];
}

/** Unlike `overlaps`, true of a line with no thickness. */
export function meets(line: Bounds, seen: Bounds): boolean {
  return overlaps({ x: line.x, y: line.y, w: line.w || 1, h: line.h || 1 }, seen);
}
