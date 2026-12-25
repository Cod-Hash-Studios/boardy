import type { AgentCapability } from "@app/types/modules/agents/enums";
import { type ArrangedNode, type ArrangedPage, holdersFirst } from "../boards";
import type { VersionPart, VersionPlace } from "../screens";
import type { Baseline } from "./delivery";

/** What a version holds, as one document: the board's pages, what each held, and its screens. */
export interface VersionSnapshot {
  pages: ArrangedPage[];
  nodes: ArrangedNode[];
  screens: VersionPlace[];
  /** Absent from a version made before parts were kept: its restore leaves them as they are. */
  parts?: VersionPart[];
  /** A delivery's alone (HIS-08). */
  baseline?: Baseline;
}

/** Screens written, added or removed between two states: by the file each shows. */
export function screensChanged(before: VersionSnapshot | null, now: VersionSnapshot): number {
  if (!before) return now.screens.length;
  const was = new Map(before.screens.map((screen) => [screen.id, screen.sha256]));
  let changed = 0;
  for (const screen of now.screens) {
    if (was.get(screen.id) !== screen.sha256) changed++;
    was.delete(screen.id);
  }
  return changed + was.size;
}

/**
 * What a board's return from `now` to `then` asks of an agent beside `arrange`: `delete` for what it
 * takes off the board, `write_screens` for a screen or a part it brings back or whose file it changes.
 */
export function neededToReturn(now: VersionSnapshot, then: VersionSnapshot): AgentCapability[] {
  const needed: AgentCapability[] = [];
  const idsOf = ({ pages, nodes, screens }: VersionSnapshot) =>
    [...pages, ...nodes, ...screens].map((one) => one.id);
  const kept = new Set(idsOf(then));
  if (idsOf(now).some((id) => !kept.has(id))) needed.push("delete");
  const shown = new Map(now.screens.map((screen) => [screen.id, screen.sha256]));
  const parts = new Map(now.parts?.map((part) => [part.path, part.sha256]));
  if (
    then.screens.some((screen) => shown.get(screen.id) !== screen.sha256) ||
    then.parts?.some((part) => parts.get(part.path) !== part.sha256)
  )
    needed.push("write_screens");
  return needed;
}

/** A state less what was deleted for good since: its pages, its nodes, its screens, and what they held. */
export function without(snapshot: VersionSnapshot, erased: ReadonlySet<string>): VersionSnapshot {
  if (erased.size === 0) return snapshot;
  const pages = snapshot.pages.filter((page) => !erased.has(page.id));
  const kept = new Set(pages.map((page) => page.id));
  const gone = new Set(erased);
  // What an erased zone or section held went with it, each holder read before what it holds.
  const nodes: VersionSnapshot["nodes"] = [];
  for (const node of [...snapshot.nodes].sort(holdersFirst)) {
    if (!kept.has(node.pageId) || gone.has(node.id) || (node.parentId && gone.has(node.parentId)))
      gone.add(node.id);
    else nodes.push(node);
  }
  return {
    ...snapshot,
    pages,
    nodes,
    screens: snapshot.screens.filter(
      (screen) =>
        kept.has(screen.pageId) &&
        !gone.has(screen.id) &&
        !(screen.parentId && gone.has(screen.parentId)),
    ),
  };
}
