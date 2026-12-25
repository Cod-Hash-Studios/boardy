import { type Camera, toView } from "@app/canvas/render/camera";
import { hashColor } from "@/lib/format";
import type { PageSnapshot } from "./page-store";

/** The others on the board (BRD-08): what is heard of them, and their cursors over the canvas. */

export interface LivePoint {
  x: number;
  y: number;
}

export interface LiveDrag {
  ids: string[];
  dx: number;
  dy: number;
}

/** Someone else's tab, as the room last heard it. */
export interface LivePeerView {
  connection: string;
  userId: string;
  name: string;
  pageId: string | null;
  cursor: LivePoint | null;
  drag: LiveDrag | null;
  /** The part of its page the tab shows, as last told. */
  view: { x: number; y: number; w: number; h: number } | null;
  /** What its person selected on its page, as last told. */
  selection: readonly string[];
}

/** The room as the board uses it: `LiveRoom` of `@app/data/modules/live/hooks` fits it. */
export interface LiveLink {
  onMoves(listener: (peers: ReadonlyMap<string, LivePeerView>) => void): () => void;
  move(pageId: string, cursor: LivePoint | null, drag: LiveDrag | null): void;
  context(
    pageId: string,
    context: { selection: string[]; view: { x: number; y: number; w: number; h: number } },
  ): void;
}

/** The page's place of an id: a node's or a screen's, as stored. */
function placeOf(snapshot: PageSnapshot, id: string) {
  return snapshot.nodes.get(id) ?? snapshot.screens.get(id) ?? null;
}

/**
 * The others on this page over the canvas: each tab's cursor, named, and what its person selected,
 * outlined in their colour, as Figma shows who holds what.
 */
export class PresenceLayer {
  readonly root: HTMLDivElement;
  readonly #cursors = new Map<string, HTMLDivElement>();
  /** Each tab's outlines, kept from one frame to the next: the camera moves them every frame. */
  readonly #selections = new Map<string, HTMLDivElement[]>();

  /** What a visitor's cursor is named: a public link's reader has none of their own. */
  readonly #visitorName: string;

  constructor(visitorName = "") {
    this.#visitorName = visitorName;
    this.root = document.createElement("div");
    this.root.setAttribute("aria-hidden", "true");
    this.root.dataset.presence = "";
    this.root.style.cssText =
      "position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:50";
  }

  /** The cursors and the selections where the camera now puts them. */
  draw(peers: ReadonlyMap<string, LivePeerView>, snapshot: PageSnapshot, view: Camera): void {
    this.#outline(peers, snapshot, view);
    const seen = new Set<string>();
    for (const peer of peers.values()) {
      if (peer.pageId !== snapshot.pageId || !peer.cursor) continue;
      seen.add(peer.connection);
      const element = this.#cursors.get(peer.connection) ?? this.#make(peer);
      const { x, y } = toView(view, peer.cursor);
      element.style.transform = `translate3d(${x}px,${y}px,0)`;
    }
    for (const [connection, element] of this.#cursors)
      if (!seen.has(connection)) {
        element.remove();
        this.#cursors.delete(connection);
      }
  }

  #outline(peers: ReadonlyMap<string, LivePeerView>, snapshot: PageSnapshot, view: Camera): void {
    const shown = new Set<string>();
    for (const peer of peers.values()) {
      if (peer.pageId !== snapshot.pageId || peer.selection.length === 0) continue;
      shown.add(peer.connection);
      const boxes = peer.selection.flatMap((id) => placeOf(snapshot, id) ?? []);
      const pool = this.#selections.get(peer.connection) ?? [];
      while (pool.length < boxes.length) {
        const box = document.createElement("div");
        box.dataset.selectedBy = peer.name;
        box.style.cssText = `position:absolute;left:0;top:0;box-sizing:border-box;border-radius:var(--radius-item);outline:2px solid ${hashColor(peer.userId)};outline-offset:2px`;
        // Under the cursors: a name is never hidden by a box.
        this.root.prepend(box);
        pool.push(box);
      }
      while (pool.length > boxes.length) pool.pop()?.remove();
      boxes.forEach((place, index) => {
        const box = pool[index];
        if (!box) return;
        const { x, y } = toView(view, place);
        box.style.transform = `translate3d(${x}px,${y}px,0)`;
        box.style.width = `${place.w * view.zoom}px`;
        box.style.height = `${place.h * view.zoom}px`;
      });
      this.#selections.set(peer.connection, pool);
    }
    for (const [connection, pool] of this.#selections)
      if (!shown.has(connection)) {
        for (const box of pool) box.remove();
        this.#selections.delete(connection);
      }
  }

  #make(peer: LivePeerView): HTMLDivElement {
    const colour = hashColor(peer.userId);
    const element = document.createElement("div");
    element.dataset.cursor = peer.name;
    element.style.cssText = "position:absolute;left:0;top:0";
    const arrow = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    arrow.setAttribute("width", "16");
    arrow.setAttribute("height", "16");
    arrow.setAttribute("viewBox", "0 0 20 20");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M3 2l13.5 8.5-6.1 1.5-3.1 6.1z");
    path.setAttribute("fill", colour);
    path.setAttribute("stroke", "white");
    path.setAttribute("stroke-width", "1.4");
    path.setAttribute("stroke-linejoin", "round");
    arrow.append(path);
    const label = document.createElement("span");
    label.textContent = peer.name || this.#visitorName;
    label.style.cssText = `position:absolute;left:14px;top:16px;white-space:nowrap;padding:3px 7px;border-radius:var(--radius-item);font:600 11px/14px var(--font-sans,system-ui);background:${colour};color:var(--color-avatar-foreground)`;
    element.append(arrow, label);
    this.root.append(element);
    this.#cursors.set(peer.connection, element);
    return element;
  }

  dispose(): void {
    this.root.remove();
    this.#cursors.clear();
    this.#selections.clear();
  }
}
