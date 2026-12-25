import { type Bounds, enclosing, type Point } from "../geometry/bounds";
import { Geometry } from "../geometry/geometry";
import type { Arrow, BoardItem } from "../model/board-item";
import type { Diff } from "../model/diff";
import type { RecordStore } from "../model/record-store";
import type { Outline } from "../tools/outline";
import type { Follower } from "../tools/tool";
import { elbow, type Stop } from "./elbow";
import { type ArrowPath, bowed, curved, headAt, pointAlong, rounded, straight } from "./path";
import {
  type Anchor,
  anchorOf,
  apart,
  edgeOf,
  GAP,
  isIn,
  placeOf,
  SIDES,
  sideOf,
  type Target,
  targetOf,
  WAYS,
} from "./target";

/** What a bent arrow gains by another side before it leaves the one it is at, in board pixels. */
const SWITCH = 40;

/** An arrow and what its ends were tied to, as they last agreed. */
interface Tie {
  readonly arrow: Arrow;
  readonly from: BoardItem | undefined;
  readonly to: BoardItem | undefined;
}

export function isArrow(item: BoardItem | undefined): item is Arrow {
  return item?.typeName === "object" && item.kind === "arrow";
}

/**
 * The board's arrows: where each is drawn, and what keeps an end on what it points at. One for a
 * store, made before its `Editor`, which takes `outline` and `follow` among its parts, `follow` the
 * last of the followers: what the others resize, arrows then reach.
 */
export class Arrows {
  readonly #store: RecordStore<BoardItem>;
  readonly #sizeOf: (arrow: Arrow) => { readonly w: number; readonly h: number };
  readonly #ties = new Map<string, Tie>();
  /** The arrows tied to each item. */
  readonly #tied = new Map<string, Set<string>>();
  /** Drawn from what the ends are on too, which may change with no change of the arrow. */
  readonly #paths = new WeakMap<Arrow, Tie & { readonly path: ArrowPath }>();
  readonly #stop: () => void;

  /** `sizeOf` measures an arrow's label, which the app alone knows how to write. */
  constructor(
    store: RecordStore<BoardItem>,
    sizeOf: (arrow: Arrow) => { readonly w: number; readonly h: number } = () => ({ w: 0, h: 0 }),
  ) {
    this.#store = store;
    this.#sizeOf = sizeOf;
    for (const item of store.values()) if (isArrow(item)) this.#tie(item);
    this.#stop = store.listen((diff) => this.#hear(diff));
  }

  close(): void {
    this.#stop();
  }

  /** The arrows tied to any of these. */
  tiedTo(ids: Iterable<string>): Set<string> {
    const all = new Set<string>();
    for (const id of ids) for (const arrow of this.#tied.get(id) ?? []) all.add(arrow);
    return all;
  }

  /** Where an arrow is drawn; the same object until it, or what it is tied to, changes. */
  path(arrow: Arrow): ArrowPath {
    const [from, to] = this.#endsOf(arrow);
    const drawn = this.#paths.get(arrow);
    if (drawn && drawn.from === from && drawn.to === to) return drawn.path;
    const path = pathOf(arrow, from, to);
    this.#paths.set(arrow, { arrow, from, to, path });
    return path;
  }

  /** The box of an arrow's words, along it; none without words. */
  label(arrow: Arrow): Bounds | null {
    if (!arrow.label?.text) return null;
    const { w, h } = this.#sizeOf(arrow);
    const middle = pointAlong(this.path(arrow).points, arrow.label.at ?? 0.5);
    return { x: middle.x - w / 2, y: middle.y - h / 2, w, h };
  }

  readonly outline: Outline = (item) => {
    if (!isArrow(item)) return null;
    const line = Geometry.line(this.path(item).points);
    const label = this.label(item);
    return label ? Geometry.group([line, Geometry.rectangle(label, true)]) : line;
  };

  readonly follow: Follower = ({ put, removed }) => {
    const told = new Set(put.map(({ id }) => id));
    const changed = [...put, ...removed];
    const ids = this.tiedTo(changed.map(({ id }) => id));
    for (const item of changed) if (isArrow(item)) ids.add(item.id);
    const arrows = [...ids].flatMap((id) => {
      const arrow = this.#store.get(id);
      return isArrow(arrow) ? [this.#followed(arrow, told)] : [];
    });
    this.#store.put(arrows);
    for (const arrow of arrows) this.#tie(arrow);
  };

  /** An arrow after a change of it, or of what it is tied to. `told`, all that was put by hand. */
  #followed(arrow: Arrow, told: ReadonlySet<string>): Arrow {
    if (arrow.fromId === null && arrow.toId === null) return arrow;
    const [from, to] = this.#endsOf(arrow);
    const was = this.#ties.get(arrow.id);
    const now = { ...arrow, fromId: from ? arrow.fromId : null, toId: to ? arrow.toId : null };
    const held = [from, to].filter((item) => item !== undefined);
    const sameEnds = was?.arrow.fromId === arrow.fromId && was.arrow.toId === arrow.toId;
    // Its points untouched, a hand changed at most where it is, not how it goes.
    if (!sameEnds || was.arrow.points !== arrow.points) {
      // Stretched or turned with what it is on, it holds to it as it did: not where its points fell.
      const along = sameEnds && held.some(({ id }) => told.has(id));
      return settled(now, placed(arrow), along ? was : { arrow, from, to }, from, to);
    }

    const gone = { x: arrow.x - was.arrow.x, y: arrow.y - was.arrow.y };
    const moves = [wayOf(was.from, from), wayOf(was.to, to)];
    // What all its ends are on went one way: it goes along, bends and all.
    const [way] = moves.filter((move) => move !== undefined);
    const together = way && moves.every((move) => move === undefined || near(move, way));
    if (gone.x !== 0 || gone.y !== 0) {
      if (together && near(way, gone) && held.length > 0) {
        const drawn = this.#paths.get(was.arrow);
        if (drawn) this.#paths.set(arrow, { arrow, from, to, path: slid(drawn.path, gone) });
        return arrow;
      }
      // Dragged away from what it was on: it lets go.
      if (!held.some(({ id }) => told.has(id))) return { ...now, fromId: null, toId: null };
    }
    const still = way && near(way, { x: 0, y: 0 }) && together;
    const lost = held.length < [arrow.fromId, arrow.toId].filter((id) => id !== null).length;
    if (still && gone.x === 0 && gone.y === 0 && was.arrow.route === arrow.route) {
      return lost ? now : arrow;
    }
    const both = was.from && was.to && from && to;
    const by = (both && together && way) || { x: 0, y: 0 };
    const points = placed(was.arrow).map(({ x, y }) => ({ x: x + by.x, y: y + by.y }));
    return settled(now, points, was, from, to);
  }

  #endsOf({ fromId, toId }: Arrow): [BoardItem | undefined, BoardItem | undefined] {
    const end = (id: string | null) => (id === null ? undefined : this.#store.get(id));
    return [end(fromId), end(toId)];
  }

  #tie(arrow: Arrow): void {
    this.#untie(arrow.id);
    if (arrow.fromId === null && arrow.toId === null) return;
    const [from, to] = this.#endsOf(arrow);
    this.#ties.set(arrow.id, { arrow, from, to });
    for (const id of [arrow.fromId, arrow.toId]) {
      if (id === null) continue;
      const tied = this.#tied.get(id);
      if (tied) tied.add(arrow.id);
      else this.#tied.set(id, new Set([arrow.id]));
    }
  }

  #untie(id: string): void {
    const was = this.#ties.get(id);
    if (!was) return;
    this.#ties.delete(id);
    for (const end of [was.arrow.fromId, was.arrow.toId]) {
      if (end === null) continue;
      const tied = this.#tied.get(end);
      tied?.delete(id);
      if (tied?.size === 0) this.#tied.delete(end);
    }
  }

  #hear({ added, updated, removed }: Diff<BoardItem>): void {
    const ids = this.tiedTo([...added.keys(), ...updated.keys(), ...removed.keys()]);
    for (const [id, item] of [...added, ...removed]) if (isArrow(item)) ids.add(id);
    for (const [id, { after }] of updated) if (isArrow(after)) ids.add(id);
    for (const id of ids) {
      const arrow = this.#store.get(id);
      if (isArrow(arrow)) this.#tie(arrow);
      else this.#untie(id);
    }
  }
}

/** Where an arrow is drawn, from it and what its ends are tied to. */
export function pathOf(
  arrow: Arrow,
  from: BoardItem | undefined,
  to: BoardItem | undefined,
): ArrowPath {
  const points = placed(arrow);
  const bends = points.slice(1, -1);
  const [first, last] = [points[0], points.at(-1)];
  if (!first || !last) return straight(points);
  if (arrow.route === undefined) return straight(points);
  if (arrow.route === "curve" && bends.length > 0) return curved(points);
  const stop = (end: Point, item: BoardItem | undefined): Stop => {
    const target = item && targetOf(item);
    const around = from?.id === to?.id ? null : (target?.box ?? null);
    // At its edge, it is where it was left: `settled` chose the side.
    return target && !isIn(target, end)
      ? { box: around, exits: [{ at: end, side: sideOf(target, end), cost: 0 }] }
      : { box: around, exits: SIDES.map((side) => ({ at: end, side, cost: 0 })) };
  };
  const corners = elbow(stop(first, from), stop(last, to), bends);
  return arrow.route === "elbow" ? rounded(corners) : bowedBy(corners);
}

/** The curve that leaves and arrives as an elbow does. */
function bowedBy(corners: readonly Point[]): ArrowPath {
  const [from, second] = corners;
  const [before, to] = corners.slice(-2);
  if (!from || !second || !before || !to) return straight(corners);
  const way = (a: Point, b: Point) => ({ x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) });
  return bowed(from, way(from, second), to, way(to, before));
}

/** Each end of a path that wears a head, as the line that draws it. */
export function headsOf(arrow: Arrow, { points }: ArrowPath, size: number): Point[][] {
  const heads = [
    arrow.head === "none" ? null : headAt(points, size),
    arrow.tail === "arrow" ? headAt([...points].reverse(), size) : null,
  ];
  return heads.filter((head) => head !== null);
}

/** An arrow's points, on the board. */
export function placed({ x, y, points }: Arrow): Point[] {
  return points.map((point) => ({ x: x + point.x, y: y + point.y }));
}

/** An arrow that goes through these points of the board. */
export function through(arrow: Arrow, points: readonly Point[]): Arrow {
  const { x, y } = points[0] ?? arrow;
  const box = enclosing(points.map((point) => ({ ...point, w: 0, h: 0 })));
  return {
    ...arrow,
    x,
    y,
    w: box?.w ?? 0,
    h: box?.h ?? 0,
    points: points.map((point) => ({ x: point.x - x, y: point.y - y })),
  };
}

/** An end tied to something. */
interface End {
  readonly target: Target;
  readonly anchor: Anchor;
}

/**
 * The arrow, its ends on what they are tied to as that stands now, held as they were in `was`; what
 * is not tied, and the bends, are where `points` has them.
 */
function settled(
  arrow: Arrow,
  points: readonly Point[],
  was: Tie,
  from: BoardItem | undefined,
  to: BoardItem | undefined,
): Arrow {
  const old = placed(was.arrow);
  const [first, last, oldFirst, oldLast] = [points[0], points.at(-1), old[0], old.at(-1)];
  if (!first || !last || !oldFirst || !oldLast) return arrow;
  const end = (now: BoardItem | undefined, then: BoardItem | undefined, at: Point): End | null =>
    now ? { target: targetOf(now), anchor: anchorOf(targetOf(then ?? now), at) } : null;
  const start = end(from, was.from, oldFirst);
  const finish = end(to, was.to, oldLast);
  const bends = points.slice(1, -1);
  const boxes = [
    start?.target.box ?? pointBox(first),
    finish?.target.box ?? pointBox(last),
  ] as const;
  const gap = gapBetween(...boxes);

  if (arrow.route === "elbow" || (arrow.route === "curve" && bends.length === 0)) {
    const around = from?.id !== to?.id;
    // One over the other, no side is better than another for long: they keep theirs.
    const stays = SIDES.every((side) => apart(...boxes, side) < 0);
    const corners = elbow(
      stopOf(start, first, gap, around, stays),
      stopOf(finish, last, gap, around, stays),
      bends,
    );
    return through(arrow, [corners[0] ?? first, ...bends, corners.at(-1) ?? last]);
  }
  const heart = (one: End | null, free: Point) =>
    !one
      ? free
      : "inside" in one.anchor
        ? placeOf(one.target, one.anchor.inside)
        : one.target.middle;
  const meet = (one: End | null, free: Point, next: Point) =>
    one && "side" in one.anchor ? edgeOf(one.target, next, gap) : heart(one, free);
  return through(arrow, [
    meet(start, first, bends[0] ?? heart(finish, last)),
    ...bends,
    meet(finish, last, bends.at(-1) ?? heart(start, first)),
  ]);
}

function stopOf(end: End | null, free: Point, gap: number, around: boolean, stays: boolean): Stop {
  if (!end) return { box: null, exits: SIDES.map((side) => ({ at: free, side, cost: 0 })) };
  const { target, anchor } = end;
  const box = around ? target.box : null;
  if ("inside" in anchor) {
    const at = placeOf(target, anchor.inside);
    return { box, exits: SIDES.map((side) => ({ at, side, cost: 0 })) };
  }
  const { middle } = target;
  const far = target.box.w + target.box.h + 1;
  const exits = (stays ? [anchor.side] : SIDES).map((side) => {
    const out = { x: middle.x + WAYS[side].x * far, y: middle.y + WAYS[side].y * far };
    return { at: edgeOf(target, out, gap), side, cost: side === anchor.side ? 0 : SWITCH };
  });
  return { box, exits };
}

/** What an end leaves before what it points at: less between two things that nearly touch. */
function gapBetween(a: Bounds, b: Bounds): number {
  return Math.min(GAP, Math.abs(Math.max(...SIDES.map((side) => apart(a, b, side)))) / 4);
}

export function pointBox({ x, y }: Point): Bounds {
  return { x, y, w: 0, h: 0 };
}

/** The way an item went, its size and its angle the same; else null. Undefined for none. */
function wayOf(was: BoardItem | undefined, now: BoardItem | undefined): Point | null | undefined {
  if (!was || !now) return undefined;
  if (was === now) return { x: 0, y: 0 };
  const [a, b] = [targetOf(was), targetOf(now)];
  const angles = ("angle" in was ? was.angle : 0) === ("angle" in now ? now.angle : 0);
  const shapes = ("shape" in was ? was.shape : "") === ("shape" in now ? now.shape : "");
  if (was.w !== now.w || was.h !== now.h || !angles || !shapes) return null;
  return { x: b.box.x - a.box.x, y: b.box.y - a.box.y };
}

function near(a: Point | null, b: Point): boolean {
  return a !== null && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;
}

function slid({ points, spans }: ArrowPath, by: Point): ArrowPath {
  const slide = (line: readonly Point[]) => line.map(({ x, y }) => ({ x: x + by.x, y: y + by.y }));
  return { points: slide(points), spans: spans.map(slide) };
}
