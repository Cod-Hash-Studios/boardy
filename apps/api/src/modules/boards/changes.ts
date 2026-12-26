import type { BoardObject, PageChangesResultDTO } from "@app/types/modules/boards/dto";
import type { Facet, SkipReason } from "@app/types/modules/boards/enums";
import {
  FACETS,
  type NodeChange,
  type PageChanges,
  type ScreenChange,
} from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { AppError, notFound } from "../../common/errors";
import { type Grant, type Tx, withTransaction } from "../../db/tenant";
import { archiveSubject, restoreSubject } from "../archives";
import { recordAudit } from "../audit";
import { type Caller, requireCapability } from "../auth";
import { changedSince, type HeldMove, holdBoard, pageContentHook, type Skipped } from "./content";
import { heldAfter, keptUnknown } from "./format";
import {
  type BoardRow,
  bumpPage,
  deleteNodeRow,
  findNode,
  findPage,
  insertNode,
  lockNode,
  lockPage,
  type NodeRow,
  nodesOf,
  type PageRow,
  setNodeArchived,
  shiftNodes,
  stampNode,
  touchBoard,
  updateNodeRow,
} from "./queries";
import { pageGone, requirePage } from "./service";

/** A malformed batch, which no state of the page makes right: the one refusal a batch answers. */
const invalidParent = (why: string) => new AppError(why, "NODE_PARENT_INVALID");

/** The page's nodes as the batch changes them, so each change reads what the ones before it did. */
export class Arrangement {
  private readonly nodes: Map<string, NodeRow>;

  constructor(rows: readonly NodeRow[]) {
    this.nodes = new Map(rows.map((row) => [row.id, { ...row }]));
  }

  get(id: string): NodeRow | undefined {
    return this.nodes.get(id);
  }

  add(row: NodeRow): void {
    this.nodes.set(row.id, row);
  }

  drop(id: string): void {
    this.nodes.delete(id);
  }

  /** On the page, and neither it nor what holds it waits archived. */
  live(id: string): NodeRow | undefined {
    const node = this.nodes.get(id);
    for (let at = node; at; at = at.parentId ? this.nodes.get(at.parentId) : undefined) {
      if (at.archivedAt) return undefined;
    }
    return node;
  }

  /** What a zone or a section holds itself, sections and objects, on the page and live. */
  heldBy(id: string): NodeRow[] {
    return [...this.nodes.values()].filter((row) => row.parentId === id && !row.archivedAt);
  }

  get size(): number {
    return this.nodes.size;
  }

  /** The node and everything it holds, at any depth. */
  subtree(id: string): NodeRow[] {
    const found: NodeRow[] = [];
    const queue = [id];
    while (queue.length > 0) {
      const at = queue.shift() as string;
      const node = this.nodes.get(at);
      if (!node) continue;
      found.push(node);
      for (const child of this.nodes.values()) if (child.parentId === at) queue.push(child.id);
    }
    return found;
  }
}

interface Batch {
  grant: Grant;
  caller: Caller;
  page: PageRow;
  board: BoardRow;
  tx: Tx;
  arrangement: Arrangement;
  held: HeldMove[];
  /** The drawings each zone or section moved takes, none unless the batch asks (`drawingsInside`). */
  drawings: ReadonlyMap<string, readonly string[]>;
  /** The objects the batch places itself when it asks for `drawings`: what holds them never carries them. */
  placed: ReadonlySet<string>;
  /** Whether an image was placed, changed or removed: the board's files are settled after. */
  images: boolean;
  /** The page revision the batch reserved first: every facet it writes is stamped with it. */
  revision: number;
  /**
   * Each node's stamps as loaded at the lock, before the batch's first write: every change is judged
   * against this copy, never against what the batch's own earlier changes stamped, so a stamp of
   * mine never masks another's.
   */
  loaded: ReadonlyMap<string, Readonly<Record<Facet, number>>>;
  /** The page's screens as loaded before the first write, when a zone or a section is changed. */
  screens: ReadonlyMap<string, { parentNodeId: string | null; placeChangedIn: number }>;
  /** What a container set aside held at the lock: each later change of it is set aside too. */
  setAside: Map<string, Facet>;
  /** Whether a restore raised the page past the reserved revision. */
  restored: boolean;
}

/** A change applied, or why it was passed over (BRD-10). */
type Outcome = true | SkipReason;

/** A parent named by a change: on this page and live, or why it is passed over. */
async function parentFor(batch: Batch, parentId: string): Promise<NodeRow | SkipReason> {
  const parent = batch.arrangement.live(parentId);
  if (parent) {
    if (parent.kind === "object") throw invalidParent("An object holds nothing");
    return parent;
  }
  if (batch.arrangement.get(parentId)) return "gone";
  const elsewhere = await findNode(batch.grant, parentId, batch.tx);
  return elsewhere ? "other_page" : "gone";
}

async function create(
  batch: Batch,
  change: Extract<NodeChange, { op: "create" }>,
): Promise<Outcome> {
  const { grant, tx, page, arrangement } = batch;
  let parentId: string | null = null;
  let depth = 0;
  if (change.kind === "zone" && change.parentId !== null) {
    throw invalidParent("A zone sits on the page");
  }
  if (change.kind === "object" && change.parentId) {
    const parent = await parentFor(batch, change.parentId);
    if (typeof parent === "string") return parent;
    parentId = parent.id;
  }
  if (change.kind === "section") {
    // On the page itself, a section stands at the first level, as one in a zone does.
    depth = 1;
    if (change.parentId !== null) {
      const parent = await parentFor(batch, change.parentId);
      if (typeof parent === "string") return parent;
      parentId = parent.id;
      depth = parent.depth + 1;
      if (depth > BOARD_LIMITS.maxDepth) return "too_deep";
    }
  }
  if (arrangement.get(change.id)) return "exists";
  if (arrangement.size >= BOARD_LIMITS.nodesPerPage) return "page_full";
  const row = {
    id: change.id,
    pageId: page.id,
    kind: change.kind,
    parentId,
    depth,
    name: change.kind === "object" ? "" : change.name,
    x: change.x,
    y: change.y,
    w: change.w,
    h: change.h,
    object: change.kind === "object" ? change.object : null,
    held: change.kind === "object" ? null : heldAfter(null, change),
    color: change.color ?? null,
    // A creation stamps: another's stale remove of what holds it then sees it.
    placeChangedIn: batch.revision,
    lookChangedIn: batch.revision,
  };
  if (!(await insertNode(grant, row, tx))) return "exists";
  arrangement.add({ ...row, archivedAt: null, revision: 1 });
  return true;
}

/** What moves with a node: itself, and what it holds but the objects the batch places itself. */
const carriedWith = (batch: Batch, node: NodeRow) =>
  node.kind === "object"
    ? [node]
    : batch.arrangement
        .subtree(node.id)
        .filter((row) => row.kind !== "object" || !batch.placed.has(row.id));

/** An object has no level: its depth is 0 wherever it is held. */
function sink(row: NodeRow, depth: number) {
  if (row.kind !== "object") row.depth += depth;
}

/** Moves the node by its new place, and what it holds by as much (BRD-04). */
async function shift(batch: Batch, node: NodeRow, x: number, y: number, depth = 0) {
  const dx = x - node.x;
  const dy = y - node.y;
  const moved = carriedWith(batch, node);
  await shiftNodes(
    batch.grant,
    moved.map((row) => row.id),
    { dx, dy, depth },
    batch.revision,
    batch.tx,
  );
  for (const row of moved) {
    row.x += dx;
    row.y += dy;
    sink(row, depth);
  }
  if (node.kind !== "object" && (dx !== 0 || dy !== 0)) {
    batch.held.push({ nodeIds: moved.map((row) => row.id), dx, dy });
  }
}

/**
 * The box a node covers: an arrow's is its points', which may run left of its start or above it; a
 * turned object's holds it as it stands, its own staying that of the object unturned (0036).
 */
export function extentOf({ x, y, w, h, object }: Pick<NodeRow, "x" | "y" | "w" | "h" | "object">) {
  if (object?.kind !== "arrow") {
    const turned = ((object && "angle" in object && object.angle) || 0) * (Math.PI / 180);
    const [cos, sin] = [Math.abs(Math.cos(turned)), Math.abs(Math.sin(turned))];
    const [overX, overY] = [(w * cos + h * sin - w) / 2, (w * sin + h * cos - h) / 2];
    return { left: x - overX, top: y - overY, right: x + w + overX, bottom: y + h + overY };
  }
  const xs = object.points.map((point) => x + point.x);
  const ys = object.points.map((point) => y + point.y);
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
}

/** What a batch places itself, by its own changes. */
const placedBy = (changes: readonly (NodeChange | ScreenChange)[]): ReadonlySet<string> =>
  new Set(
    changes.flatMap((change) =>
      change.op === "move" || change.op === "resize" || change.op === "reparent" ? change.id : [],
    ),
  );

const movedBy = (changes: readonly (NodeChange | ScreenChange)[]): ReadonlySet<string> =>
  new Set(
    changes.flatMap((change) =>
      change.op === "move" || change.op === "reparent" ? change.id : [],
    ),
  );

/**
 * What each zone or section moved takes when the batch asks for `drawings`: the drawings nothing
 * holds, lying entirely inside it as the page stood before, so two sections that swap their places
 * each keep their own; never one the batch places itself.
 */
export function drawingsInside(
  rows: readonly NodeRow[],
  taking: ReadonlySet<string>,
  placed: ReadonlySet<string>,
): Map<string, string[]> {
  const drawn = rows.flatMap((row) =>
    row.kind === "object" && row.parentId === null && !placed.has(row.id)
      ? { id: row.id, box: extentOf(row) }
      : [],
  );
  return new Map(
    rows
      .filter((row) => taking.has(row.id) && row.kind !== "object")
      .map((row) => {
        const frame = extentOf(row);
        const inside = drawn.filter(
          ({ box }) =>
            box.left >= frame.left &&
            box.top >= frame.top &&
            box.right <= frame.right &&
            box.bottom <= frame.bottom,
        );
        return [row.id, inside.map(({ id }) => id)];
      }),
  );
}

/** The drawings a container moved takes, by as much as it moved. */
async function takeDrawings(batch: Batch, id: string, dx: number, dy: number) {
  // One removed by the batch before the move is on the page no more.
  const taken = (batch.drawings.get(id) ?? []).flatMap((one) => batch.arrangement.get(one) ?? []);
  if (taken.length === 0 || (dx === 0 && dy === 0)) return;
  await shiftNodes(
    batch.grant,
    taken.map((row) => row.id),
    { dx, dy, depth: 0 },
    batch.revision,
    batch.tx,
  );
  for (const row of taken) {
    row.x += dx;
    row.y += dy;
  }
}

async function reparent(
  batch: Batch,
  change: Extract<NodeChange, { op: "reparent" }>,
): Promise<Outcome> {
  const node = batch.arrangement.live(change.id);
  if (!node) return "gone";
  // Onto the page itself: the first level, where nothing can hold it in a cycle nor too deep.
  const parent = change.parentId === null ? null : await parentFor(batch, change.parentId);
  if (typeof parent === "string") return parent;
  if (node.kind === "object") {
    const place = { parentId: parent?.id ?? null, x: change.x, y: change.y };
    await updateNodeRow(batch.grant, node.id, place, batch.tx, { placeChangedIn: batch.revision });
    Object.assign(node, place);
    return true;
  }
  const subtree = batch.arrangement.subtree(node.id);
  // Two people dropping each section into the other: the second finds a cycle, passed over.
  if (parent && subtree.some((row) => row.id === parent.id)) return "cycle";
  // A container takes the kind of its place (BRD-03): on the page the tinted ground, a zone at the
  // first level; inside another, its section, one level below it.
  const kind = parent ? "section" : "zone";
  const depth = (parent ? parent.depth + 1 : 0) - node.depth;
  if (Math.max(...subtree.map((row) => row.depth)) + depth > BOARD_LIMITS.maxDepth) {
    return "too_deep";
  }
  const parentId = parent?.id ?? null;
  // Its own row in one statement: its parent, its kind and its level together, as its shape asks
  // at every step (a zone at level 0 on the page, a section below one).
  await updateNodeRow(batch.grant, node.id, { parentId, kind, depthBy: depth }, batch.tx, {
    placeChangedIn: batch.revision,
  });
  node.parentId = parentId;
  node.kind = kind;
  node.depth += depth;
  // Then what it holds, each as many levels up or down, and all of it to where it was dropped.
  const dx = change.x - node.x;
  const dy = change.y - node.y;
  const carried = carriedWith(batch, node);
  const below = carried.filter((row) => row.id !== node.id);
  await shiftNodes(
    batch.grant,
    below.map((row) => row.id),
    { dx, dy, depth },
    batch.revision,
    batch.tx,
  );
  await shiftNodes(batch.grant, [node.id], { dx, dy, depth: 0 }, batch.revision, batch.tx);
  for (const row of below) sink(row, depth);
  for (const row of carried) {
    row.x += dx;
    row.y += dy;
  }
  if (dx !== 0 || dy !== 0) batch.held.push({ nodeIds: subtree.map((row) => row.id), dx, dy });
  await takeDrawings(batch, node.id, dx, dy);
  return true;
}

async function remove(batch: Batch, node: NodeRow) {
  const { grant, tx, caller, page, board } = batch;
  if (node.kind === "object") {
    if (node.object?.kind === "image") batch.images = true;
    await deleteNodeRow(grant, node.id, tx);
    batch.arrangement.drop(node.id);
    return;
  }
  await archiveNode(caller, { page, board }, node, tx);
  node.archivedAt = new Date();
}

/**
 * The undo of a container drawn around things: what it holds goes where it was
 * before the batch archives it. A zone hands its screens, its sections and its objects to the page,
 * each section keeping its level, the first. A section hands its own to its parent, one level up.
 */
async function release(batch: Batch, node: NodeRow): Promise<Outcome> {
  const to = node.kind === "zone" ? null : node.parentId;
  for (const held of batch.arrangement.heldBy(node.id)) {
    await updateNodeRow(batch.grant, held.id, { parentId: to }, batch.tx, {
      placeChangedIn: batch.revision,
    });
    held.parentId = to;
    await shift(batch, held, held.x, held.y, node.kind === "zone" ? 0 : -1);
  }
  await pageContentHook
    .get()
    .releaseScreens(batch.grant, batch.page.id, node.id, to, batch.revision, batch.tx);
  return true;
}

/**
 * The undo of the caller's own deletion of a zone or a section: back from the
 * archives with what it held, through `archives`' door, or why not. The organization's bounds are
 * locked by the screens' `wouldRestore`, after the board, the page and the entry, the order every
 * screen's write and the archives' restore take them in.
 */
async function restore(
  batch: Batch,
  change: Extract<NodeChange, { op: "restore" }>,
): Promise<Outcome> {
  const { caller, arrangement } = batch;
  // An agent's link deletes as its person: restoring, it could undo theirs.
  if (caller.actor.kind === "agent") return "gone";
  const node = arrangement.get(change.id);
  if (!node || node.kind === "object" || !node.archivedAt) return "gone";
  if (arrangement.size >= BOARD_LIMITS.nodesPerPage) return "page_full";
  const outcome = await restoreSubject(batch.grant, node.kind, node.id, batch.tx, {
    actor: caller.actor,
    deletedByUserId: caller.user.id,
    pageId: batch.page.id,
  });
  if (outcome !== "restored") return outcome;
  // The restored row alone takes the batch's reserved revision, whatever the archives' restore
  // raised the page to: within this batch, its stamp is not in the loaded copy and never sets aside
  // my next change; across batches, `answered` marks it seen at the answer.
  await stampNode(batch.grant, node.id, batch.revision, batch.tx);
  batch.restored = true;
  node.archivedAt = null;
  return true;
}

/**
 * BRD-06: an image object names a file sent for this board (`screens`' uploads); one naming any other
 * key is passed over as gone, one the bounds cannot count again as `bounds`. Its address is answered on read, never stored.
 */
async function withImageKnown(
  batch: Batch,
  object: BoardObject,
): Promise<BoardObject | "gone" | "bounds"> {
  if (object.kind !== "image") return object;
  batch.images = true;
  const content = pageContentHook.get();
  const claimed = await content.claimImage(batch.grant, batch.board.id, object.fileKey, batch.tx);
  if (claimed !== "ok") return claimed;
  const { url: _address, video: plays, ...image } = object;
  if (!plays) return image;
  // A video it plays names a file of the board as its image does.
  const video = await content.claimImage(batch.grant, batch.board.id, plays.fileKey, batch.tx);
  return video === "ok" ? { ...image, video: { fileKey: plays.fileKey } } : video;
}

async function applyNodeChange(batch: Batch, change: NodeChange): Promise<Outcome> {
  const { grant, tx, arrangement } = batch;
  if (change.op === "create" && change.kind === "object") {
    const object = await withImageKnown(batch, change.object);
    if (typeof object === "string") return object;
    return create(batch, { ...change, object });
  }
  if (change.op === "create") return create(batch, change);
  if (change.op === "reparent") return reparent(batch, change);
  if (change.op === "restore") return restore(batch, change);
  const node = arrangement.live(change.id);
  if (!node) return "gone";
  switch (change.op) {
    case "move": {
      const [dx, dy] = [change.x - node.x, change.y - node.y];
      await shift(batch, node, change.x, change.y);
      await takeDrawings(batch, node.id, dx, dy);
      return true;
    }
    case "resize":
      await updateNodeRow(
        grant,
        node.id,
        { x: change.x, y: change.y, w: change.w, h: change.h },
        tx,
        { placeChangedIn: batch.revision },
      );
      Object.assign(node, { x: change.x, y: change.y, w: change.w, h: change.h });
      return true;
    case "rename":
      await updateNodeRow(grant, node.id, { name: change.name }, tx, {
        lookChangedIn: batch.revision,
      });
      node.name = change.name;
      return true;
    case "recolor":
      await updateNodeRow(grant, node.id, { color: change.color }, tx, {
        lookChangedIn: batch.revision,
      });
      node.color = change.color;
      return true;
    case "hold": {
      const stamp = { lookChangedIn: batch.revision };
      if (node.object) {
        const { group, locked, layer, ...drawing } = node.object;
        const object = { ...drawing, ...heldAfter({ group, locked, layer }, change) };
        await updateNodeRow(grant, node.id, { object }, tx, stamp);
        node.object = object;
      } else {
        const held = heldAfter(node.held, change);
        await updateNodeRow(grant, node.id, { held }, tx, stamp);
        node.held = held;
      }
      return true;
    }
    case "redraw": {
      if (node.kind !== "object") throw invalidParent("Only an object is drawn");
      if (node.object?.kind === "image") batch.images = true;
      const drawn = keptUnknown(node.object, change.object, change.format);
      const object = await withImageKnown(batch, drawn);
      if (typeof object === "string") return object;
      await updateNodeRow(grant, node.id, { object }, tx, { lookChangedIn: batch.revision });
      node.object = object;
      return true;
    }
    case "remove": {
      if (change.release && node.kind !== "object") {
        const released = await release(batch, node);
        if (released !== true) return released;
      }
      await remove(batch, node);
      return true;
    }
  }
}

const CONTAINER_OPS: ReadonlySet<string> = new Set(["move", "resize", "reparent", "remove"]);

/**
 * BRD-29 to BRD-33: the facet another batch wrote since the change's base, judged before every other
 * reason, so a skip of another reason proves the facet unwritten since (`answered`, on the client).
 * A container's `remove` is also judged on the place of everything it holds, at any depth, screens
 * included: archiving it would take away what another put or made in it since.
 */
function changedFacet(batch: Batch, change: NodeChange | ScreenChange): Facet | null {
  if (change.op === "create" || change.op === "restore") return null;
  const carried = batch.setAside.get(change.id);
  if (carried) return carried;
  const { base } = change;
  if (base === undefined) return null;
  // A remove's base per facet; every other op writes one facet, its base one integer.
  const baseOf = (facet: Facet) => (typeof base === "number" ? base : base[facet]);
  const stamps = batch.loaded.get(change.id);
  for (const facet of FACETS[change.op]) {
    if (changedSince(stamps?.[facet], baseOf(facet))) return facet;
  }
  const node = batch.arrangement.get(change.id);
  if (change.op !== "remove" || !node || node.kind === "object") return null;
  const holders = new Set(batch.arrangement.subtree(node.id).map((row) => row.id));
  // One rule for what it holds: any facet another changed since sets the delete aside.
  for (const id of holders) {
    const held = batch.loaded.get(id);
    if (changedSince(held?.place, baseOf("place"))) return "place";
    if (changedSince(held?.look, baseOf("look"))) return "look";
  }
  for (const screen of batch.screens.values()) {
    if (screen.parentNodeId !== null && holders.has(screen.parentNodeId)) {
      if (changedSince(screen.placeChangedIn, baseOf("place"))) return "place";
    }
  }
  return null;
}

/**
 * A zone's or a section's move, resize or reparent set aside: what it held at the lock is set aside
 * with it, or each carried thing's own move, sent after its container's (`toWire`), would pull it out
 * of a container that stayed where the other put it.
 */
function keepContents(batch: Batch, change: NodeChange, facet: Facet) {
  const node = batch.arrangement.get(change.id);
  if (!node || node.kind === "object" || !CONTAINER_OPS.has(change.op) || change.op === "remove") {
    return;
  }
  const holders = new Set(batch.arrangement.subtree(node.id).map((row) => row.id));
  for (const id of holders) if (id !== node.id) batch.setAside.set(id, facet);
  for (const [id, screen] of batch.screens) {
    if (screen.parentNodeId !== null && holders.has(screen.parentNodeId)) {
      batch.setAside.set(id, facet);
    }
  }
}

function isScreenChange(change: NodeChange | ScreenChange): change is ScreenChange {
  return (
    change.op === "moveScreen" ||
    change.op === "reparentScreen" ||
    change.op === "resizeScreen" ||
    change.op === "holdScreen"
  );
}

/**
 * BRD-03 to BRD-06, BRD-10, BRD-29 to BRD-34: a batch of gestures, in one transaction. A change
 * carrying `base` is applied only if what it writes was not changed by another batch since that
 * revision; else it is skipped `changed` with the facet. One without a
 * base, from a tab of the build before, is applied as before, the last write winning. A change the
 * page's state since makes impossible is answered in `skipped` with its reason, never refused. Only a
 * malformed batch or an access lost is.
 */
export async function changePage(
  caller: Caller,
  pageId: string,
  { changes, drawings }: PageChanges,
): Promise<PageChangesResultDTO> {
  const { grant } = caller;
  const { board } = await requirePage(caller, pageId, "edit");
  // The route asks a link to arrange; what a `remove` takes away is deleted, or archived.
  if (caller.agent && changes.some((change) => change.op === "remove"))
    requireCapability(caller.agent, "delete");
  return withTransaction(async (tx) => {
    // The board before the page, as every write of a board's pages takes them (`./tables.ts`).
    // Held before anything is written: the state a pause or a pass left is kept as a version (HIS-01).
    if (!(await holdBoard(caller, board.id, tx))) throw pageGone();
    const page = await lockPage(grant, pageId, tx);
    if (!page) throw pageGone();
    // Reserved first: the stamps the batch writes hold it; the answer's revision is the page's last.
    let revision = await bumpPage(grant, pageId, tx);
    const rows = await nodesOf(grant, [pageId], tx);
    const arrangement = new Arrangement(rows);
    const containers = changes.some((change) => {
      if (isScreenChange(change) || !CONTAINER_OPS.has(change.op)) return false;
      const kind = arrangement.get(change.id)?.kind;
      return kind === "zone" || kind === "section";
    });
    const placed = drawings ? placedBy(changes) : new Set<string>();
    const batch: Batch = {
      grant,
      caller,
      page,
      board,
      tx,
      arrangement,
      held: [],
      drawings: drawings ? drawingsInside(rows, movedBy(changes), placed) : new Map(),
      placed,
      images: false,
      revision,
      loaded: new Map(
        rows.map((row) => [row.id, { place: row.placeChangedIn, look: row.lookChangedIn }]),
      ),
      // One query more, for a batch changing a zone or a section alone, before its first write.
      screens: containers
        ? new Map(
            (await pageContentHook.get().placeStamps(grant, pageId, tx)).map((row) => [
              row.id,
              row,
            ]),
          )
        : new Map(),
      setAside: new Map(),
      restored: false,
    };
    let applied = 0;
    const passed: Skipped[] = [];
    const screenChanges: ScreenChange[] = [];
    // Every restore first: it locks its archive entry, ranked before the file an image claims.
    const restores = changes.filter((change) => change.op === "restore");
    const ordered = [...restores, ...changes.filter((change) => change.op !== "restore")];
    for (const change of ordered) {
      if (isScreenChange(change)) {
        screenChanges.push(change);
        continue;
      }
      const facet = changedFacet(batch, change);
      if (facet) {
        passed.push({ id: change.id, reason: "changed", facet });
        keepContents(batch, change, facet);
        continue;
      }
      const outcome = await applyNodeChange(batch, change);
      if (outcome === true) applied++;
      else passed.push({ id: change.id, reason: outcome });
    }
    // A screen a container set aside held stays with it; the rest go to `screens`.
    const handed = screenChanges.filter((change) => {
      const facet = batch.setAside.get(change.id);
      if (facet) passed.push({ id: change.id, reason: "changed", facet });
      return !facet;
    });
    const screens = await pageContentHook.get().apply(
      grant,
      caller.actor,
      pageId,
      handed,
      batch.held,
      revision,
      tx,
      // Read before the first write when a container changed: a release of mine stamped since.
      containers
        ? new Map([...batch.screens].map(([id, screen]) => [id, screen.placeChangedIn]))
        : undefined,
    );
    applied += screens.applied;
    if (batch.images) await pageContentHook.get().settleImages(grant, board.id, tx);
    const skipped = [...passed, ...screens.skipped];
    if (batch.restored) revision = (await findPage(grant, pageId, tx))?.revision ?? revision;
    // A person's hand alone: an agent's batch leaves `last_hand_change_at` as it was.
    await touchBoard(grant, board.id, !caller.agent, tx);
    await recordAudit(
      {
        grant,
        action: "page.changed",
        actor: caller.actor,
        targetType: "page",
        targetId: pageId,
        boards: [board],
        metadata: { applied, skipped: skipped.length },
      },
      tx,
    );
    return { revision, applied, skipped };
  });
}

/** A zone or a section into the archives, with what it holds (Deletion). */
async function archiveNode(
  caller: Caller,
  { page, board }: { page: PageRow; board: { id: string; projectId: string; name: string } },
  node: NodeRow,
  tx: Tx,
) {
  const { grant } = caller;
  await setNodeArchived(grant, node.id, true, tx);
  await archiveSubject(
    grant,
    caller.user.id,
    {
      kind: node.kind === "zone" ? "zone" : "section",
      subjectId: node.id,
      label: node.name,
      place: { kind: "board", name: board.name },
      holds: null,
      within: { projectId: board.projectId, boardId: board.id, pageId: page.id },
    },
    tx,
  );
  await recordAudit(
    {
      grant,
      action: "node.archived",
      actor: caller.actor,
      targetType: "node",
      targetId: node.id,
      boards: [board],
      metadata: { kind: node.kind, name: node.name },
    },
    tx,
  );
}

const nodeGone = () => notFound("No such zone or section", "NODE_NOT_FOUND");

/** `DELETE /api/v1/nodes/{id}`: a zone or a section archived; an object is the batch's `remove`. */
export async function archiveNodeById(caller: Caller, id: string): Promise<void> {
  const { grant } = caller;
  const node = await findNode(grant, id);
  if (!node || node.archivedAt) throw nodeGone();
  const { board } = await requirePage(caller, node.pageId, "edit", nodeGone);
  if (node.kind === "object") {
    throw new AppError("An object is removed by the page's batch", "NODE_NOT_ARCHIVED");
  }
  await withTransaction(async (tx) => {
    if (!(await holdBoard(caller, board.id, tx))) throw nodeGone();
    const page = await lockPage(grant, node.pageId, tx);
    if (!page || !(await lockNode(grant, id, tx))) throw nodeGone();
    const arrangement = new Arrangement(await nodesOf(grant, [page.id], tx));
    const live = arrangement.live(id);
    if (!live) throw nodeGone();
    await archiveNode(caller, { page, board }, live, tx);
    await bumpPage(grant, page.id, tx);
    await touchBoard(grant, board.id, !caller.agent, tx);
  });
}
