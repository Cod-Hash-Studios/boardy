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
  /** The screen before them in the prototype they play (BRD-73), wherever it lies; else `null`. */
  plays: string | null;
}

/** An element of a screen's file, by its place in the file of that SHA-256; `null` for the page itself. */
export interface WrittenPart {
  screenId: string;
  sha256: string;
  at: number | null;
}

/** The room as the board uses it: `LiveRoom` of `@app/data/modules/live/hooks` fits it. */
export interface LiveLink {
  onMoves(listener: (peers: ReadonlyMap<string, LivePeerView>) => void): () => void;
  /** Each screen an agent writes, and the element that holds what it changed (BRD-74). */
  onWritten?(listener: (written: WrittenPart) => void): () => void;
  move(pageId: string, cursor: LivePoint | null, drag: LiveDrag | null): void;
  context(
    pageId: string,
    context: { selection: string[]; view: { x: number; y: number; w: number; h: number } },
  ): void;
}

/** The screen played beside the board, in the colour of who plays it (PRO-27). */
export class PlayedMark {
  readonly root: HTMLDivElement;
  #id: string | null = null;

  constructor() {
    this.root = document.createElement("div");
    this.root.setAttribute("aria-hidden", "true");
    this.root.hidden = true;
  }

  get id(): string | null {
    return this.#id;
  }

  set(id: string | null, colour: string): void {
    this.#id = id;
    this.root.dataset.playing = id ?? "";
    this.root.style.cssText = `position:absolute;left:0;top:0;z-index:49;pointer-events:none;border-radius:var(--radius-item);outline:3px solid ${colour};outline-offset:1px;box-shadow:0 0 40px 4px color-mix(in oklab,${colour} 45%,transparent)`;
    if (!id) this.root.hidden = true;
  }

  draw(page: PageSnapshot, view: Camera): void {
    const place = this.#id ? page.screens.get(this.#id) : undefined;
    this.root.hidden = !place;
    if (!place) return;
    const { x, y } = toView(view, place);
    this.root.style.transform = `translate3d(${x}px,${y}px,0)`;
    this.root.style.width = `${place.w * view.zoom}px`;
    this.root.style.height = `${place.h * view.zoom}px`;
  }
}

/** A screen narrower than this in the view has its players marked with no name. */
const NAMED_FROM_PX = 140;

/** The page's place of an id: a node's or a screen's, as stored. */
function placeOf(snapshot: PageSnapshot, id: string) {
  return snapshot.nodes.get(id) ?? snapshot.screens.get(id) ?? null;
}

/**
 * The others on this page over the canvas: each tab's cursor, named, and what its person selected,
 * outlined in their colour, as Figma shows who holds what. Who plays the prototype is marked on the
 * screen before them (BRD-73).
 */
export class PresenceLayer {
  readonly root: HTMLDivElement;
  readonly #cursors = new Map<string, HTMLDivElement>();
  /** Each tab's outlines, kept from one frame to the next: the camera moves them every frame. */
  readonly #selections = new Map<string, HTMLDivElement[]>();
  /** The players' marks, by tab, in one row for each screen played, by its id. */
  readonly #players = new Map<string, HTMLDivElement>();
  readonly #rows = new Map<string, HTMLDivElement>();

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
    this.#markPlayed(peers, snapshot, view);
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

  /** On the screen's top right corner, whatever the zoom: the name leaves a screen too small for it. */
  #markPlayed(peers: ReadonlyMap<string, LivePeerView>, page: PageSnapshot, view: Camera): void {
    const played = new Set<string>();
    const players = new Set<string>();
    for (const peer of peers.values()) {
      const place = peer.plays ? page.screens.get(peer.plays) : undefined;
      if (!place) continue;
      played.add(place.id);
      players.add(peer.connection);
      const row = this.#rows.get(place.id) ?? this.#makeRow(place.id);
      const { x, y } = toView(view, { x: place.x + place.w, y: place.y });
      row.style.transform = `translate3d(${x}px,${y}px,0) translate(calc(-100% + 8px),-50%)`;
      const mark = this.#players.get(peer.connection) ?? this.#makePlayer(peer);
      const name = mark.lastElementChild as HTMLElement;
      name.hidden = place.w * view.zoom < NAMED_FROM_PX;
      if (mark.parentElement !== row) row.append(mark);
    }
    for (const [connection, mark] of this.#players)
      if (!players.has(connection)) {
        mark.remove();
        this.#players.delete(connection);
      }
    for (const [id, row] of this.#rows)
      if (!played.has(id)) {
        row.remove();
        this.#rows.delete(id);
      }
  }

  #makeRow(screenId: string): HTMLDivElement {
    const row = document.createElement("div");
    row.dataset.played = screenId;
    row.style.cssText = "position:absolute;left:0;top:0;display:flex;gap:4px";
    this.root.prepend(row);
    this.#rows.set(screenId, row);
    return row;
  }

  #makePlayer(peer: LivePeerView): HTMLDivElement {
    const mark = document.createElement("div");
    const name = peer.name || this.#visitorName;
    mark.dataset.playedBy = name;
    mark.style.cssText = `display:flex;align-items:center;gap:4px;height:20px;padding:0 6px;border-radius:var(--radius-item);font:600 11px/14px var(--font-sans,system-ui);background:${hashColor(peer.userId)};color:var(--color-avatar-foreground)`;
    const glyph = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    glyph.setAttribute("width", "8");
    glyph.setAttribute("height", "8");
    glyph.setAttribute("viewBox", "0 0 8 8");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M1.5 .8v6.4L7 4z");
    path.setAttribute("fill", "currentColor");
    glyph.append(path);
    const label = document.createElement("span");
    label.textContent = name;
    label.style.whiteSpace = "nowrap";
    mark.append(glyph, label);
    this.#players.set(peer.connection, mark);
    return mark;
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
    this.#players.clear();
    this.#rows.clear();
  }
}
