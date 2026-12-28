import { BOARD_LAYOUT } from "@app/types/modules/boards/layout";
import type { Rect } from "./changes";
import type { PageNode, PageSnapshot } from "./page-store";

const holds = (r: Rect, x: number, y: number): boolean =>
  x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

/** The deepest zone or section under a point (the smallest on a tie), but those left out. */
export function containerAt(
  snapshot: Pick<PageSnapshot, "nodes">,
  x: number,
  y: number,
  exclude?: ReadonlySet<string>,
): PageNode | null {
  let best: PageNode | null = null;
  for (const node of snapshot.nodes.values()) {
    if (node.kind === "object" || exclude?.has(node.id) || !holds(node, x, y)) continue;
    if (
      !best ||
      node.depth > best.depth ||
      (node.depth === best.depth && node.w * node.h < best.w * best.h)
    )
      best = node;
  }
  return best;
}

/**
 * The sections whose first row stands in their title's band, by id: their title is worn above
 * their corner, outside, and nothing they hold is sent below a band they do not keep.
 */
export function titledAbove(snapshot: PageSnapshot): Set<string> {
  const above = new Set<string>();
  const held = (parentId: string | null, y: number) => {
    const holder = parentId ? snapshot.nodes.get(parentId) : undefined;
    if (holder?.kind === "section" && y < holder.y + BOARD_LAYOUT.titleBand - 1)
      above.add(holder.id);
  };
  for (const screen of snapshot.screens.values()) held(screen.parentId, screen.y);
  // A picture counts as a screen does: the name would lie on it from afar.
  for (const node of snapshot.nodes.values())
    if (node.kind !== "object" || node.object?.kind === "image") held(node.parentId, node.y);
  return above;
}
