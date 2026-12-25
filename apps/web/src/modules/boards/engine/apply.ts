import {
  type Held,
  type Hold,
  heldOf,
  type NodeDraft,
  type PageChange,
  type Skipped,
  type SkipReason,
} from "./changes";
import {
  type ApplyResult,
  MAX_DEPTH,
  type PageNode,
  type PageSnapshot,
  type ScreenPlace,
} from "./page-store";

type Nodes = Map<string, PageNode>;
type Screens = Map<string, ScreenPlace>;

/** A section with no parent sits at depth 1, as if under a zone: four levels stay below it. */
export function depthUnder(parent: PageNode | null, kind: PageNode["kind"]): number {
  if (kind !== "section") return 0;
  return parent ? parent.depth + 1 : 1;
}

/**
 * The kind a container takes where it is put (BRD-03): on the page it is the tinted ground, a zone;
 * inside another it is a section. One tool draws both, and a container moved in or out changes with
 * its place.
 */
export const kindAt = (parentId: string | null): "zone" | "section" =>
  parentId === null ? "zone" : "section";

function descendants(nodes: Nodes, id: string): PageNode[] {
  const out: PageNode[] = [];
  const queue = [id];
  for (let at = queue.shift(); at !== undefined; at = queue.shift())
    for (const node of nodes.values())
      if (node.parentId === at) {
        out.push(node);
        queue.push(node.id);
      }
  return out;
}

function parentRefusal(
  nodes: Nodes,
  id: string,
  kind: PageNode["kind"],
  parentId: string | null,
): SkipReason | null {
  // The page itself holds a zone, an object and a section alike.
  if (parentId === null) return null;
  const parent = nodes.get(parentId);
  if (!parent) return "NODE_PARENT_ON_OTHER_PAGE";
  if (parent.kind === "object") return "PARENT_NOT_A_CONTAINER";
  // Drawn, it has no level and holds nothing: any section takes it.
  if (kind === "object") return null;
  const below = descendants(nodes, id);
  if (parentId === id || below.some((n) => n.id === parentId)) return "PARENT_CYCLE";
  const own = nodes.get(id);
  const height = own ? Math.max(0, ...below.map((n) => n.depth - own.depth)) : 0;
  return depthUnder(parent, "section") + height > MAX_DEPTH ? "SECTION_TOO_DEEP" : null;
}

function create(nodes: Nodes, draft: NodeDraft): SkipReason | null {
  if (nodes.has(draft.id)) return "ALREADY_EXISTS";
  // Made a zone, it is made on the page: only a move puts a container inside another.
  if (draft.kind === "zone" && draft.parentId !== null) return "PARENT_NOT_A_CONTAINER";
  const refusal = parentRefusal(nodes, draft.id, draft.kind, draft.parentId);
  if (refusal) return refusal;
  const parent = draft.parentId ? (nodes.get(draft.parentId) ?? null) : null;
  nodes.set(draft.id, {
    ...draft,
    color: draft.color ?? null,
    depth: depthUnder(parent, draft.kind),
  });
  return null;
}

/** A drawing has no level: its depth is 0 wherever it is held. */
const sunk = (node: PageNode, by: number): PageNode =>
  node.kind === "object" ? node : { ...node, depth: node.depth + by };

function reparent(nodes: Nodes, node: PageNode, parentId: string | null): SkipReason | null {
  const refusal = parentRefusal(nodes, node.id, node.kind, parentId);
  if (refusal) return refusal;
  const parent = parentId ? (nodes.get(parentId) ?? null) : null;
  // A container takes the kind of its place: the ground on the page, a section inside another.
  const kind = node.kind === "object" ? node.kind : kindAt(parentId);
  const shift = depthUnder(parent, kind) - node.depth;
  for (const below of descendants(nodes, node.id)) nodes.set(below.id, sunk(below, shift));
  nodes.set(node.id, { ...node, kind, parentId, depth: node.depth + shift });
  return null;
}

/** A zone or a section takes what it holds with it, as its archive will (`ARCHIVABLE_NODE`). */
function remove(nodes: Nodes, screens: Screens, node: PageNode): void {
  const gone = new Set([node.id, ...descendants(nodes, node.id).map((n) => n.id)]);
  for (const id of gone) nodes.delete(id);
  for (const screen of screens.values())
    if (screen.parentId && gone.has(screen.parentId)) screens.delete(screen.id);
}

/**
 * Before a container drawn around things is removed by its undo: a zone gives what it holds to the
 * page, each section keeping its level, the first; a section gives it to its parent, each section one
 * level up, each thing where it stands.
 */
function release(nodes: Nodes, screens: Screens, node: PageNode): SkipReason | null {
  const below = [...nodes.values()].filter((n) => n.parentId === node.id);
  const up = node.kind === "zone" ? 0 : 1;
  for (const screen of screens.values())
    if (screen.parentId === node.id) screens.set(screen.id, { ...screen, parentId: node.parentId });
  for (const held of below) {
    for (const n of descendants(nodes, held.id)) nodes.set(n.id, sunk(n, -up));
    nodes.set(held.id, { ...sunk(held, -up), parentId: node.parentId });
  }
  return null;
}

/** A zone or a section back with what it held, as the page held it; what stands since is left. */
function restore(
  nodes: Nodes,
  screens: Screens,
  change: Extract<PageChange, { type: "node.restore" }>,
): SkipReason | null {
  if (nodes.has(change.id)) return "ALREADY_EXISTS";
  const root = change.nodes.find((n) => n.id === change.id);
  if (!root) return "NOT_FOUND";
  if (root.parentId !== null && !nodes.has(root.parentId)) return "NODE_PARENT_ON_OTHER_PAGE";
  for (const node of change.nodes) if (!nodes.has(node.id)) nodes.set(node.id, node);
  for (const screen of change.screens) if (!screens.has(screen.id)) screens.set(screen.id, screen);
  return null;
}

/** Its groups, its lock and its layer once a hold is applied: a field it leaves out stays. */
function held<T extends Held>(one: T, change: Hold): T {
  const { group = one.group, locked = one.locked, layer = one.layer } = change;
  const { group: _group, locked: _locked, layer: _layer, ...rest } = one;
  const now = { group: group ?? undefined, locked: locked ?? undefined, layer: layer ?? undefined };
  return { ...rest, ...heldOf(now) } as T;
}

function applyOne(nodes: Nodes, screens: Screens, change: PageChange): SkipReason | null {
  if (change.type === "node.create") return create(nodes, change.node);
  if (change.type === "node.restore") return restore(nodes, screens, change);
  if (
    change.type === "screen.move" ||
    change.type === "screen.resize" ||
    change.type === "screen.reparent" ||
    change.type === "screen.hold"
  ) {
    const screen = screens.get(change.id);
    if (!screen) return "NOT_FOUND";
    if (change.type === "screen.move") {
      screens.set(screen.id, { ...screen, x: change.x, y: change.y });
      return null;
    }
    if (change.type === "screen.hold") {
      screens.set(screen.id, held(screen, change));
      return null;
    }
    if (change.type === "screen.resize") {
      // Its image was drawn at its old width: never stretched, it waits for the one drawn at the new.
      const stale = change.w !== screen.w || change.h !== screen.h;
      screens.set(screen.id, {
        ...screen,
        x: change.x,
        y: change.y,
        w: change.w,
        h: change.h,
        ...(stale ? { previewUrl: null, previewVersion: null } : {}),
      });
      return null;
    }
    const parent = change.parentId ? nodes.get(change.parentId) : null;
    if (change.parentId && !parent) return "NODE_PARENT_ON_OTHER_PAGE";
    if (parent?.kind === "object") return "PARENT_NOT_A_CONTAINER";
    screens.set(screen.id, { ...screen, parentId: change.parentId });
    return null;
  }
  const node = nodes.get(change.id);
  if (!node) return "NOT_FOUND";
  switch (change.type) {
    case "node.move":
      nodes.set(node.id, { ...node, x: change.x, y: change.y });
      return null;
    case "node.resize":
      nodes.set(node.id, { ...node, x: change.x, y: change.y, w: change.w, h: change.h });
      return null;
    case "node.rename":
      nodes.set(node.id, { ...node, name: change.name });
      return null;
    case "node.recolor":
      nodes.set(node.id, { ...node, color: change.color });
      return null;
    case "node.hold":
      if (node.kind === "object") return "NOT_FOUND";
      nodes.set(node.id, held(node, change));
      return null;
    case "node.redraw":
      if (node.kind !== "object") return "NOT_FOUND";
      nodes.set(node.id, { ...node, object: change.object });
      return null;
    case "node.reparent":
      return reparent(nodes, node, change.parentId);
    case "node.remove": {
      const held = change.release && node.kind !== "object" ? release(nodes, screens, node) : null;
      if (held) return held;
      remove(nodes, screens, nodes.get(node.id) ?? node);
      return null;
    }
  }
}

/**
 * Applies a batch as the server does, in order, in one revision: a change it
 * cannot apply is skipped with its reason, never thrown, and the rest go
 * through. Pure: the snapshot passed in is never changed.
 */
export function applyChanges(snapshot: PageSnapshot, changes: readonly PageChange[]): ApplyResult {
  const nodes: Nodes = new Map(snapshot.nodes);
  const screens: Screens = new Map(snapshot.screens);
  const applied: PageChange[] = [];
  const skipped: Skipped[] = [];
  // Every restore first, as the server applies them.
  const ordered = [
    ...changes.filter((change) => change.type === "node.restore"),
    ...changes.filter((change) => change.type !== "node.restore"),
  ];
  for (const change of ordered) {
    const reason = applyOne(nodes, screens, change);
    if (reason) skipped.push({ change, reason });
    else applied.push(change);
  }
  if (applied.length === 0) return { snapshot, applied, skipped };
  return {
    snapshot: { ...snapshot, revision: snapshot.revision + 1, nodes, screens },
    applied,
    skipped,
  };
}
