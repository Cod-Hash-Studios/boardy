import { type Bounds, enclosing } from "@app/canvas/geometry/bounds";
import { turned } from "@app/canvas/geometry/geometry";
import type { PageSnapshot } from "../engine/page-store";

/** Room for a section's title above it, and for air around the page. */
const LEAST_AIR = 48;
const AIR = 0.04;

/** The box that holds a whole page, what is turned as it is seen; `null` for an empty one. */
export function areaOf(page: Pick<PageSnapshot, "nodes" | "screens">): Bounds | null {
  const boxes: Bounds[] = [...page.screens.values()];
  for (const node of page.nodes.values()) {
    const { x, y, w, h, object } = node;
    const angle = object && "angle" in object ? object.angle : undefined;
    if (angle === undefined) boxes.push(node);
    else {
      const corners = [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ];
      const about = { x: x + w / 2, y: y + h / 2 };
      for (const corner of turned(corners, (angle * Math.PI) / 180, about))
        boxes.push({ ...corner, w: 0, h: 0 });
    }
  }
  return enclosing(boxes);
}

/** What the picture of a page shows (PRJ-08). */
export function pictureAreaOf(page: Pick<PageSnapshot, "nodes" | "screens">): Bounds | null {
  const area = areaOf(page);
  if (!area) return null;
  const air = Math.max(LEAST_AIR, Math.max(area.w, area.h) * AIR);
  return { x: area.x - air, y: area.y - air, w: area.w + 2 * air, h: area.h + 2 * air };
}
