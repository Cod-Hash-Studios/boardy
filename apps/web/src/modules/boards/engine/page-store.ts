import type { BoardObject, PageDTO } from "@app/types/modules/boards/dto";
import type { DrawnWarning } from "@app/types/modules/boards/enums";
import type { Held, NodeKind, PageChange, Rect, Skipped } from "./changes";

/** A zone is 0, a section its parent's plus one; 5 is refused (BRD-03, `SECTION_TOO_DEEP`). */
export const MAX_DEPTH = 4;

/** A zone's or a section's groups, lock and layer are its own; an object's are in its drawing. */
export interface PageNode extends Rect, Held {
  id: string;
  kind: NodeKind;
  /** The zone or section that holds a section or an object; null on the page itself. */
  parentId: string | null;
  depth: number;
  name: string;
  /** Its drawing, as the API gives it. */
  object: BoardObject | null;
  /** A colour of its own, `#rrggbb`; absent or null for the page's default (`canvas/theme.ts`). */
  color?: string | null;
}

/** A screen as the page places it. Its content is `screens`'; the store gives where to read it. */
export interface ScreenPlace extends Rect, Held {
  id: string;
  parentId: string | null;
  name: string;
  /** The live screen's address, for a sandboxed `<iframe>`; null while it has none. */
  url: string | null;
  /** A still image of it, drawn by the engine when the live screen is too small or too far. */
  previewUrl: string | null;
  /** Its thumbnail, a few kilobytes: what the board reads of it first, where it has one. */
  thumbUrl?: string | null;
  /** Its large image, read while it stands wider on the display than `previewUrl` shows sharp. */
  largeUrl?: string | null;
  /** Its image at twice its width, for a screen the large one shows soft near 100 %. */
  sharpUrl?: string | null;
  /**
   * Its place in its page's far view (`PageSnapshot.far`), in the pixels of the one picture at
   * `url`; null where the page has none, or drawn before this screen last changed.
   */
  far?: (Rect & { url: string; box: Rect }) | null;
  /**
   * What its content is: an address is signed again on every read, so the live page reloads when
   * this changes alone (BRD-07), never because its address did.
   */
  version: string;
  /** Which still `previewUrl` shows, likewise; null while none was drawn. */
  previewVersion: string | null;
  /**
   * Which drawing `previewUrl` shows, by a name that holds from one visit to the next (when it was
   * drawn): what the copies this browser keeps of it are filed under. Absent or null where the
   * page's picture has no such name (a version's page), and nothing is kept of it.
   */
  drawing?: string | null;
  /** Its last write was an agent's: marked as such for a moment when it arrives (BRD-07). */
  byAgent: boolean;
  /** When its file was last written, an ISO instant; absent where no write is awaited. */
  writtenAt?: string;
  /** What its last drawing could not show whole: marked beside its name. */
  drawnWarnings?: readonly DrawnWarning[];
  /**
   * A page sized by its viewport, drawn at its device's height: its image, shown close up instead of
   * its live page, which would change shape as one zooms in; null for every other screen.
   */
  stillUrl?: string | null;
  /**
   * What goes on moving in its first viewport, `h` high, as a silent loop of its drawing: `scale` of
   * its pixels for one of the page's. Null for a screen where nothing moves.
   */
  clip?: { url: string; h: number; scale: number } | null;
}

export interface PageSnapshot {
  pageId: string;
  revision: number;
  /** The finer tiles of the page's far view, by name, each with the drawing it is served at. */
  far?: PageDTO["far"];
  nodes: ReadonlyMap<string, PageNode>;
  screens: ReadonlyMap<string, ScreenPlace>;
}

export interface ApplyResult {
  snapshot: PageSnapshot;
  applied: readonly PageChange[];
  skipped: readonly Skipped[];
}

/**
 * The one door between the engine and a page. The engine reads a snapshot,
 * listens for a new one, and hands every gesture over as one batch. The
 * server-backed store (`usePageChanges`) and v2's local copy are two
 * implementations; `MemoryPageStore` is the stand-in for tests and the bench.
 * `subscribe` and `read` have `useSyncExternalStore`'s shape: `read` returns
 * the same object until the page changes.
 */
export interface PageStore {
  read(): PageSnapshot;
  subscribe(listener: () => void): () => void;
  /** Applies a gesture's batch at once, optimistically, and sends it. */
  apply(changes: readonly PageChange[]): ApplyResult;
}

export function emptySnapshot(pageId: string): PageSnapshot {
  return { pageId, revision: 0, nodes: new Map(), screens: new Map() };
}
