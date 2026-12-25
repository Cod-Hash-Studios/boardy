import { BOARD_LAYOUT as L } from "@app/types/modules/boards/layout";
import type { Executor, Grant } from "../../db/tenant";
import { reshapeNodes, shownNodesOf } from "../boards";
import { reshapeScreens, screensOfPages } from "./queries";
import { type FlowBox, reflow } from "./reflow";

/**
 * A page re-laid around a screen whose height went from `from` to `h` (`./reflow.ts`), grown or
 * shrunk, written: its zones and sections, then its other screens. Its caller holds the page
 * locked, as every writer of its boxes does; `from` is 0 for a screen just placed. Answers whether
 * anything moved.
 */
export async function relayPage(
  grant: Grant,
  pageId: string,
  screen: { id: string; from: number; h: number },
  tx: Executor,
): Promise<boolean> {
  const [nodes, shown] = await Promise.all([
    shownNodesOf(grant, [pageId], tx),
    screensOfPages(grant, [pageId], tx),
  ]);
  const flow: FlowBox[] = [
    ...nodes.map(({ id, kind, parentId, x, y, w, h }) => ({ id, kind, parentId, x, y, w, h })),
    ...shown.map(({ id, parentNodeId, x, y, w, h }) => ({
      id,
      kind: "screen" as const,
      parentId: parentNodeId,
      x,
      y,
      w,
      h: id === screen.id ? screen.from : h,
    })),
  ];
  const boxes = reflow(flow, { id: screen.id, h: screen.h });
  const nodeIds = new Set(nodes.map((node) => node.id));
  const others = [...boxes].filter(([id]) => id !== screen.id);
  await reshapeNodes(grant, new Map(others.filter(([id]) => nodeIds.has(id))), tx);
  await reshapeScreens(grant, pageId, new Map(others.filter(([id]) => !nodeIds.has(id))), tx);
  return others.length > 0;
}

/**
 * A screen placed by its writer's own coordinates stands exactly there, and nothing else moves:
 * who gives a place answers for it, as one bringing a whole layout in does, whose later places
 * would all be wrong had the first ones pushed the page. Only a holder it sticks out of grows to
 * hold it, a section then its own holder, each to its padding under what it holds; one that holds
 * it already keeps its size, whatever margin its writer chose.
 */
export async function holdPlaced(
  grant: Grant,
  pageId: string,
  screen: { parentNodeId: string | null; y: number; h: number },
  tx: Executor,
): Promise<void> {
  if (!screen.parentNodeId) return;
  const nodes = await shownNodesOf(grant, [pageId], tx);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const grown = new Map<string, { y: number; h: number }>();
  let bottom = screen.y + screen.h;
  for (
    let holder = byId.get(screen.parentNodeId);
    holder;
    holder = holder.parentId ? byId.get(holder.parentId) : undefined
  ) {
    if (bottom <= holder.y + holder.h) break;
    const needed = bottom + (holder.kind === "zone" ? L.zonePadding : L.sectionPadding) - holder.y;
    grown.set(holder.id, { y: holder.y, h: needed });
    bottom = holder.y + needed;
  }
  if (grown.size > 0) await reshapeNodes(grant, grown, tx);
}
