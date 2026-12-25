import { pileOf } from "@app/canvas/frames/stack";
import type { BoardItem } from "@app/canvas/model/board-item";
import { heldOf, unsigned } from "../engine/changes";
import type { PageNode, PageSnapshot, ScreenPlace } from "../engine/page-store";

/** What each node and screen of a page is to the canvas; `null` for a node with no drawing. */
export function itemOf(node: PageNode): BoardItem | null {
  const { id, name, parentId, x, y, w, h } = node;
  const place = { id, parentId, color: node.color ?? null, x, y, w, h };
  if (node.kind !== "object") return { ...place, typeName: "section", name, ...heldOf(node) };
  return node.object && { ...unsigned(node.object), ...place, typeName: "object" };
}

export function screenItemOf(screen: ScreenPlace): BoardItem {
  const { id, name, parentId, x, y, w, h } = screen;
  return { id, typeName: "screen", name, parentId, x, y, w, h, ...heldOf(screen) };
}

/** The place of all a page holds in the one pile it is drawn in, bottom first (`pileOf`). */
export function ranksOf(page: PageSnapshot): ReadonlyMap<string, number> {
  const nodes = [...page.nodes.values()].flatMap((node) => itemOf(node) ?? []);
  return pileOf([...nodes, ...[...page.screens.values()].map(screenItemOf)]);
}
