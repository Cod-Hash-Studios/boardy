/**
 * What the engine asks of a page: one typed change per act, sent in one batch
 * per gesture (`POST /api/v1/pages/{id}/changes`).
 * Structural on purpose: `packages/types/src/modules/boards/` holds the wire
 * DTOs, and the integration maps these onto them one to one (same `type`
 * strings, same fields), so a DTO change breaks that mapping's compile, not
 * the engine.
 *
 * Positions are absolute, never deltas: a batch built on an older revision is
 * applied all the same, and an absolute move commutes per node (last write wins).
 */
import type { BoardObject } from "@app/types/modules/boards/dto";
import type { PageNode, ScreenPlace } from "./page-store";

export type NodeKind = "zone" | "section" | "object";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A thing's groups, the innermost first, its lock and its layer (BRD-52). */
export interface Held {
  group?: readonly string[];
  locked?: true;
  layer?: number;
}

/** What a thing has of them, its groups a list of their own. */
export const heldOf = ({ group, locked, layer }: Held): Held & { group?: string[] } => ({
  ...(group ? { group: [...group] } : {}),
  ...(locked ? { locked } : {}),
  ...(layer === undefined ? {} : { layer }),
});

/** What is written of them: a field left out stays as it is, `null` takes it away. */
export type Hold = { readonly [Field in keyof Held]?: Held[Field] | null };

/**
 * A drawing without the addresses its files are read at, which are signed again on every read: what
 * a hand writes of it, and what is compared.
 */
export function unsigned(object: BoardObject): BoardObject {
  if (object.kind !== "image") return object;
  const { url: _url, video, ...image } = object;
  return video ? { ...image, video: { fileKey: video.fileKey } } : image;
}

/**
 * A node as created: its depth is derived from its parent, never sent. An object's groups, lock and
 * layer are in its body.
 */
export interface NodeDraft extends Rect, Held {
  id: string;
  kind: NodeKind;
  parentId: string | null;
  name: string;
  object: BoardObject | null;
  color?: string | null;
}

export type NodeChange =
  | { type: "node.create"; node: NodeDraft }
  | { type: "node.move"; id: string; x: number; y: number }
  | ({ type: "node.resize"; id: string } & Rect)
  | { type: "node.rename"; id: string; name: string }
  /** Its own colour chosen, or `null` for the page's default back. */
  | { type: "node.recolor"; id: string; color: string | null }
  | { type: "node.reparent"; id: string; parentId: string | null }
  /** A zone's or a section's groups, lock and layer. */
  | ({ type: "node.hold"; id: string } & Hold)
  /** An object's drawing changed (an arrow's points, a note's text): the wire's `redraw`. */
  | { type: "node.redraw"; id: string; object: BoardObject }
  /**
   * With `release`, the undo of a container drawn around things: a zone first gives what it holds to
   * the page, a section to its parent, each where it stands.
   */
  | { type: "node.remove"; id: string; release?: true }
  /**
   * The undo of this tab's deletion of a zone or a section: back from the archives with what it held,
   * the subtree as it was for the optimistic apply; the wire's `restore` names its id alone.
   */
  | {
      type: "node.restore";
      id: string;
      nodes: readonly PageNode[];
      screens: readonly ScreenPlace[];
    };

/** A screen's place on the page; its content is `screens`', written by an agent alone. */
export type ScreenChange =
  | { type: "screen.move"; id: string; x: number; y: number }
  /** Its frame's size: the screen's HTML reflows at the new width (BRD-04). */
  | ({ type: "screen.resize"; id: string } & Rect)
  | { type: "screen.reparent"; id: string; parentId: string | null }
  | ({ type: "screen.hold"; id: string } & Hold);

export type PageChange = NodeChange | ScreenChange;

/** Why a change was left out of a batch: the server answers the first in `skipped`. */
export type SkipReason =
  | "NOT_FOUND"
  | "SECTION_TOO_DEEP"
  | "NODE_PARENT_ON_OTHER_PAGE"
  | "PARENT_NOT_A_CONTAINER"
  | "PARENT_CYCLE"
  | "ALREADY_EXISTS";

/** A gesture the page refused, and why: said near the pointer, the thing put back where it was. */
export interface Refusal {
  id: string;
  reason: SkipReason;
}

export interface Skipped {
  change: PageChange;
  reason: SkipReason;
}
