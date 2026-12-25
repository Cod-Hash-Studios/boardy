import type { ScreenTreeNodeDTO } from "@app/types/modules/screens/dto";
import type { ScreenEdit } from "@app/types/modules/screens/inputs";
import { folded } from "@app/utils/folded";

/** The layers' lines, what a person picks among them and where one goes (BRD-55, BRD-56): no React here. */

/** What a line stands for: an element of a screen, or what lies on the page (`page-layers.ts`). */
export interface LayerNode<N> {
  /** Its place among the others, which names it. */
  at: string | number;
  kind: string;
  words: string;
  children: readonly N[];
  hidden?: boolean | undefined;
  locked?: boolean | undefined;
}

export interface LayerRow<N extends LayerNode<N> = ScreenTreeNodeDTO> {
  node: N;
  /** From 1, as `aria-level` counts. */
  level: number;
  parent: LayerRow<N> | null;
  /** `null` for a line that holds none. */
  open: boolean | null;
  position: number;
  size: number;
  /** Locked, or held by what is: nothing but freeing it changes it. */
  frozen: boolean;
  /** Where its words match the search. */
  match: readonly [number, number] | null;
}

/** The levels open until a person opens or closes one. */
const OPEN_LEVELS = 2;

/**
 * The lines shown: the tree as it is opened, or, searched, every line whose words or kind match, on
 * one level, in the page's order.
 */
export function rowsOf<N extends LayerNode<N>>(
  nodes: readonly N[],
  opened: ReadonlyMap<N["at"], boolean>,
  search: string,
  kindOf: (kind: N["kind"]) => string,
): LayerRow<N>[] {
  const sought = folded(search.trim());
  const rows: LayerRow<N>[] = [];
  const add = (held: readonly N[], level: number, parent: LayerRow<N> | null) => {
    for (const [index, node] of held.entries()) {
      const open =
        node.children.length === 0 ? null : (opened.get(node.at) ?? level <= OPEN_LEVELS);
      const row: LayerRow<N> = {
        node,
        level,
        parent,
        open,
        position: index + 1,
        size: held.length,
        frozen: Boolean(node.locked || parent?.frozen),
        match: null,
      };
      const from = sought ? folded(node.words).indexOf(sought) : -1;
      if (!sought) rows.push(row);
      else if (from >= 0 || folded(kindOf(node.kind)).startsWith(sought))
        rows.push({
          ...row,
          level: 1,
          open: null,
          match: from >= 0 ? [from, from + sought.length] : null,
        });
      if (sought || open) add(node.children, level + 1, row);
    }
  };
  add(nodes, 1, null);
  return sought ? rows.map((row, at) => ({ ...row, position: at + 1, size: rows.length })) : rows;
}

/** Lines drawn past each edge of the view, so a scroll shows no blank one. */
const BEYOND = 8;

/** The lines a scrolled view draws, of `count` of one height. */
export function windowOf(
  { top, height }: { top: number; height: number },
  row: number,
  count: number,
): { from: number; to: number } {
  const from = Math.max(0, Math.min(count, Math.floor(top / row)) - BEYOND);
  return { from, to: Math.min(count, Math.ceil((top + height) / row) + BEYOND) };
}

/** The elements picked in a screen, by their places in the version of its file `sha256` names. */
export interface ElementPick {
  screenId: string;
  sha256: string;
  nodes: readonly Pick<ScreenTreeNodeDTO, "at" | "kind" | "words">[];
}

/**
 * The elements still picked once the file changed: each the one line that is and says the same, none
 * where several do, so a change is never written on another than the one picked.
 */
export function followed(
  pick: ElementPick,
  tree: { sha256: string; nodes: readonly ScreenTreeNodeDTO[] },
): ElementPick["nodes"] {
  if (pick.sha256 === tree.sha256) return pick.nodes;
  const wanted = new Map<string, ScreenTreeNodeDTO[]>(
    pick.nodes.map(({ kind, words }) => [`${kind} ${words}`, []]),
  );
  const look = (nodes: readonly ScreenTreeNodeDTO[]) => {
    for (const node of nodes) {
      wanted.get(`${node.kind} ${node.words}`)?.push(node);
      look(node.children);
    }
  };
  look(tree.nodes);
  return [...wanted.values()].flatMap(([one, ...twins]) =>
    one && twins.length === 0 ? [one] : [],
  );
}

/** The lines from the page's own down to an element's by its place; none where the tree has none for it. */
export function pathTo<N extends LayerNode<N>>(nodes: readonly N[], at: N["at"]): N[] {
  for (const node of nodes) {
    if (node.at === at) return [node];
    const below = pathTo(node.children, at);
    if (below.length > 0) return [node, ...below];
  }
  return [];
}

/** The line shown that an element is in: its own, or the closest of those that hold it. */
export function rowAt(rows: readonly LayerRow[], at: number): LayerRow | undefined {
  return rows.findLast(({ node }) => node.at <= at && at < node.at + (node.file?.size ?? 1));
}

export type Where = "before" | "after" | "inside";
type Move = Extract<ScreenEdit, { kind: "move" }>;

/** What holds no other element, or only what dresses its words. */
const LEAVES: ReadonlySet<ScreenTreeNodeDTO["kind"]> = new Set([
  "title",
  "text",
  "button",
  "link",
  "image",
  "video",
  "field",
  "part",
]);
export const holdsOthers = (node: Pick<ScreenTreeNodeDTO, "kind">) => !LEAVES.has(node.kind);

/** Whether `node` may go beside `target`: neither itself nor what it holds. */
export const mayGo = (node: ScreenTreeNodeDTO, target: ScreenTreeNodeDTO) =>
  target.at < node.at || target.at >= node.at + (node.file?.size ?? 1);

/**
 * The move of an element beside another line, or into it: after the last it shows, since a wrapper
 * the tree skips may hold them.
 */
export function moveTo(at: number, target: ScreenTreeNodeDTO, where: Where): Move {
  const last = where === "inside" ? target.children.at(-1) : undefined;
  return last && last.at !== at
    ? { kind: "move", at, to: last.at, where: "after" }
    : { kind: "move", at, to: target.at, where };
}

/** Where a move leaves its element, by the places of the file once moved; `size`: what `to` holds, itself among it. */
export function landsAt(move: Move, node: ScreenTreeNodeDTO, size: number): number {
  const at = move.where === "before" ? move.to : move.to + size;
  return at > node.at ? at - (node.file?.size ?? 1) : at;
}
