import type { Bounds, Point } from "../geometry/bounds";
import { Geometry } from "../geometry/geometry";
import { type Arrow, type BoardItem, isLine } from "../model/board-item";
import { LIMITS } from "../model/limits";
import { type ChosenWidth, drawnAt } from "../shapes/line-width";
import { ENTERED_LINE } from "../shapes/shape-tools";
import { Edit } from "../tools/edit";
import type { Editor } from "../tools/editor";
import { slackAt } from "../tools/pick";
import type { Cursor, Gesture, Pointer, Press, Tool } from "../tools/tool";
import { type Arrows, isArrow, placed, pointBox, through } from "./arrows";
import { between, nearestAlong, pointAlong } from "./path";
import { edgeOf, GAP, isIn, type Target, targetOf } from "./target";

/** In CSS pixels, as all that follows: how near a handle a press has it. */
const REACH = 8;
/** A line shorter than this has no handle at its middle. */
const SHORTEST = 40;
/** This near the line it would be without it, a bend goes. */
const FLAT = 6;
/** From this size, what an end is dropped on is pointed at in one place of it, not as a whole. */
const LARGE = 240;
/** But this near its edge, still as a whole. */
const EDGE = 12;
/** With Shift, an end goes round the other by steps of this, in radians. */
const TURN = Math.PI / 12;
/** This near the middle of its arrow, as a part of its length, a label is put right there. */
const MIDDLE = 0.03;

/** What the person chose for the arrow they draw next; a width absent, the one that suits the zoom. */
export type ArrowLook = ChosenWidth &
  Partial<Pick<Arrow, "color" | "dash" | "route" | "head" | "tail">>;

/** Draws an arrow from what the press is on to what it is let go on. */
export class ArrowTool implements Tool {
  readonly id = "arrow";
  readonly letter = "a";
  readonly cursor: Cursor = { kind: "cross" };
  readonly entered = ENTERED_LINE;
  readonly #look: () => ArrowLook;

  constructor(look: () => ArrowLook = () => ({})) {
    this.#look = look;
  }

  press(pointer: Pointer, editor: Editor): Press | null {
    if (pointer.button === 2) return null;
    return {
      drag: (start) => {
        const id = editor.newId();
        const at = { x: Math.round(start.board.x), y: Math.round(start.board.y) };
        const hit = hitAt(start, editor);
        const from = hit && !hit.precise ? edgeOf(hit.target, start.board, GAP) : at;
        const arrow: Arrow = {
          color: null,
          ...drawnAt(editor.camera.zoom, this.#look()),
          id,
          typeName: "object",
          kind: "arrow",
          parentId: null,
          ...pointBox(from),
          points: [],
          fromId: hit?.target.item.id ?? null,
          toId: null,
        };
        editor.select([]);
        editor.write([through(arrow, [from, at])]);
        const gesture = endGesture(editor, id, "to", start);
        return {
          ...gesture,
          end: () => {
            const made = editor.board.get(id);
            if (isArrow(made) && made.w === 0 && made.h === 0 && !(made.fromId && made.toId)) {
              editor.remove([id]);
              return;
            }
            editor.select([id]);
            editor.take();
          },
        };
      },
    };
  }

  hover(pointer: Pointer, editor: Editor): void {
    const hit = hitAt(pointer, editor);
    editor.show(hit ? { hovered: editor.board.geometry(hit.target.item) } : {});
    editor.point(this.cursor);
  }
}

/** What of a selected arrow a hand may take. */
export type ArrowHandle =
  | { readonly kind: "from" | "to"; readonly at: Point }
  /** A bend placed by hand: `index` among its points. */
  | { readonly kind: "bend"; readonly index: number; readonly at: Point }
  /** The middle of one of its path's spans, or beside the words there: it bends, or slides, an elbow's. */
  | { readonly kind: "span"; readonly index: number; readonly at: Point };

/** The handles an arrow selected alone wears. */
export function handlesOf(arrow: Arrow, arrows: Arrows, zoom: number): ArrowHandle[] {
  const points = placed(arrow);
  const [from, to] = [points[0], points.at(-1)];
  if (!from || !to) return [];
  const handles: ArrowHandle[] = [
    { kind: "from", at: from },
    { kind: "to", at: to },
  ];
  if (arrow.route !== "elbow") {
    for (const [index, at] of points.entries()) {
      if (index > 0 && index < points.length - 1) handles.push({ kind: "bend", index, at });
    }
    if (points.length >= LIMITS.arrowPoints) return handles;
  }
  const words = arrows.label(arrow);
  for (const [index, span] of arrows.path(arrow).spans.entries()) {
    const [start, end] = [span[0], span.at(-1)];
    if (!start || !end || between(start, end) * zoom < SHORTEST) continue;
    const at = words ? besideWords(span, words, REACH / zoom) : pointAlong(span, 0.5);
    if (at) handles.push({ kind: "span", index, at });
  }
  return handles;
}

/** The first place of a span, from its middle on, that leaves its words to be read and taken. */
function besideWords(span: readonly Point[], words: Bounds, reach: number): Point | null {
  const box = Geometry.rectangle(words, true);
  for (let part = 0.5; part < 1; part += 1 / 64) {
    const at = pointAlong(span, part);
    if (box.distanceTo(at) >= reach) return at;
  }
  return null;
}

/**
 * The tool that selects, with an arrow's own handles: its ends, which bind, its bends, and its
 * label, which slides along it. All else is `select`'s.
 */
export function withArrows(select: Tool, arrows: Arrows): Tool {
  return {
    id: select.id,
    ...(select.letter ? { letter: select.letter } : {}),
    cursor: select.cursor,
    press(pointer, editor) {
      const arrow = pointer.button === 2 ? null : heldAlone(editor);
      const handle = arrow && handleAt(arrow, arrows, pointer, editor);
      if (arrow && handle) {
        return {
          drag: (start) => {
            if (!("index" in handle)) {
              return endGesture(editor, arrow.id, handle.kind, start);
            }
            return handle.kind === "span" && arrow.route === "elbow"
              ? slideGesture(editor, arrows, arrow, handle.index)
              : bendGesture(editor, arrow, handle);
          },
          click: ({ clicks }) => {
            if (clicks !== 2) return;
            const straightened = without(arrow, arrows, handle);
            if (straightened) editor.step(() => editor.write([straightened]));
            else editor.open(arrow);
          },
        };
      }
      const press = select.press(pointer, editor);
      if (!arrow || !press || !onLabel(arrow, arrows, pointer.board)) return press;
      return { ...press, drag: () => labelGesture(editor, arrows, arrow) };
    },
    hover(pointer, editor) {
      const arrow = heldAlone(editor);
      const handle = arrow && handleAt(arrow, arrows, pointer, editor);
      if (!arrow || (!handle && !onLabel(arrow, arrows, pointer.board))) {
        if (select.hover) select.hover(pointer, editor);
        else editor.point(select.cursor);
        return;
      }
      editor.show({});
      const slides = handle?.kind === "span" && arrow.route === "elbow";
      const level = slides && isLevel(arrows.path(arrow).spans[handle.index]);
      editor.point(slides ? { kind: "resize", angle: level ? Math.PI / 2 : 0 } : { kind: "hand" });
    },
    key: (key, editor) => select.key?.(key, editor) ?? false,
    leave: (editor) => select.leave?.(editor),
  };
}

function heldAlone(editor: Editor): Arrow | null {
  const [only, ...others] = editor.selected();
  return others.length === 0 && isArrow(only) && !editor.board.isLocked(only) ? only : null;
}

function handleAt(
  arrow: Arrow,
  arrows: Arrows,
  { board }: Pointer,
  editor: Editor,
): ArrowHandle | null {
  const { zoom } = editor.camera;
  let nearest: ArrowHandle | null = null;
  let reach = REACH / zoom;
  for (const handle of handlesOf(arrow, arrows, zoom)) {
    const away = between(handle.at, board);
    if (away > reach || (away === reach && nearest)) continue;
    nearest = handle;
    reach = away;
  }
  const isTied = arrow.fromId !== null || arrow.toId !== null;
  if (nearest || arrow.route !== "elbow" || !isTied || onLabel(arrow, arrows, board)) {
    return nearest;
  }
  // Tied, it does not go elsewhere: any part of it slides.
  const spans = arrows.path(arrow).spans;
  const index = spans.findIndex((span) => Geometry.line(span).distanceTo(board) <= slackAt(editor));
  return index === -1 ? null : { kind: "span", index, at: board };
}

function onLabel(arrow: Arrow, arrows: Arrows, at: Point): boolean {
  const box = arrows.label(arrow);
  return box !== null && Geometry.rectangle(box, true).distanceTo(at) === 0;
}

interface Hit {
  readonly target: Target;
  /** Pointed at in this very place, not as a whole. */
  readonly precise: boolean;
}

/**
 * What an arrow's end let go here is tied to: what is on top, but for lines, for a section's ground
 * and, with ⌘, for anything. An unfilled shape gives way to what shows through it.
 */
function hitAt(pointer: Pointer, editor: Editor): Hit | null {
  if (pointer.command) return null;
  const { board, camera } = editor;
  const { x, y } = pointer.board;
  const slack = slackAt(editor);
  let top: Target | null = null;
  let hollow: Target | null = null;
  const over = (item: BoardItem, other: Target | null) =>
    !other || board.compare(item, other.item) > 0;
  const named = pointer.named === undefined ? undefined : board.get(pointer.named);
  const items = named
    ? [named]
    : board.near({ x: x - slack, y: y - slack, w: 2 * slack, h: 2 * slack });
  for (const item of items) {
    if (isLine(item)) continue;
    if (board.isLocked(item)) continue;
    const target = targetOf(item);
    const onRim = item === named || target.rim.distanceTo(pointer.board) <= slack;
    if (!onRim && (item.typeName === "section" || !isIn(target, pointer.board, 0))) continue;
    const seenThrough =
      !onRim && item.typeName === "object" && item.kind === "shape" && item.fill === undefined;
    if (seenThrough) hollow = over(item, hollow) ? target : hollow;
    else top = over(item, top) ? target : top;
  }
  const isGround = top?.item.typeName === "section" && hollow && over(hollow.item, top);
  const target = isGround ? hollow : (top ?? hollow);
  if (!target) return null;
  const precise =
    target.item.typeName !== "section" &&
    Math.min(target.box.w, target.box.h) * camera.zoom >= LARGE &&
    isIn(target, pointer.board, EDGE / camera.zoom);
  return { target, precise };
}

/**
 * Gives an arrow other points, on the board, until someone else does or removes it. Not by `Edit`,
 * which leaves alone a field it changes to what it was: what follows moves the arrow's start, from
 * which all its points are told.
 */
function shaping(editor: Editor, id: string) {
  let last = editor.board.get(id);
  return (points: readonly Point[], ends: Partial<Pick<Arrow, "fromId" | "toId">> = {}) => {
    const now = editor.board.get(id);
    if (!isArrow(now) || !isArrow(last)) return;
    if (now.points !== last.points || now.x !== last.x || now.y !== last.y) {
      last = undefined;
      return;
    }
    editor.write([through({ ...now, ...ends }, points)]);
    last = editor.board.get(id);
  };
}

/** Moves an end of an arrow, tied to what it is over. */
function endGesture(editor: Editor, id: string, which: "from" | "to", start: Pointer): Gesture {
  const arrow = editor.board.get(id);
  const shape = shaping(editor, id);
  const constraints = editor.constrain({ kind: "point", ids: new Set([id]) });
  if (!isArrow(arrow)) return { move() {} };
  const points = placed(arrow);
  const at = which === "from" ? 0 : points.length - 1;
  const origin = points[at] ?? start.board;
  const next = points[which === "from" ? 1 : at - 1] ?? origin;
  const other = editor.board.get((which === "from" ? arrow.toId : arrow.fromId) ?? "");
  const otherEnd = points[which === "from" ? points.length - 1 : 0] ?? origin;
  const put = (end: Point, item: BoardItem | null) =>
    shape(
      points.map((point, index) => (index === at ? end : point)),
      which === "from" ? { fromId: item?.id ?? null } : { toId: item?.id ?? null },
    );
  return {
    scrolls: true,
    move(pointer) {
      const hit = hitAt(pointer, editor);
      // Both its ends on one thing, it goes from a place of it to another.
      const apart = hit?.target.item !== other || (hit?.precise && isIn(hit.target, otherEnd));
      if (hit && apart) {
        constraints.guides = [];
        constraints.target = null;
        put(hit.precise ? pointer.board : edgeOf(hit.target, next, GAP), hit.target.item);
        editor.show({ hovered: editor.board.geometry(hit.target.item) });
        return;
      }
      const free = {
        x: Math.round(origin.x + pointer.board.x - start.board.x) - origin.x,
        y: Math.round(origin.y + pointer.board.y - start.board.y) - origin.y,
      };
      const boxAt = ({ x, y }: Point) => pointBox({ x: origin.x + x, y: origin.y + y });
      const gone = constraints.adjust(free, boxAt, pointer);
      const end = boxAt(gone);
      put(pointer.shift && arrow.route !== "elbow" ? stepped(next, end) : end, null);
      editor.show({});
    },
  };
}

/** A point put on the nearest of the directions round another. */
function stepped(about: Point, { x, y }: Point): Point {
  const angle = Math.round(Math.atan2(y - about.y, x - about.x) / TURN) * TURN;
  const reach = (x - about.x) * Math.cos(angle) + (y - about.y) * Math.sin(angle);
  return { x: about.x + reach * Math.cos(angle), y: about.y + reach * Math.sin(angle) };
}

/** Moves a bend, or makes one where a span is taken. Brought back in line, it goes. */
function bendGesture(
  editor: Editor,
  arrow: Arrow,
  { kind, index }: Extract<ArrowHandle, { index: number }>,
): Gesture {
  const shape = shaping(editor, arrow.id);
  const points = placed(arrow);
  const before = points.slice(0, kind === "bend" ? index : index + 1);
  const after = points.slice(index + 1);
  // An end at the edge of a thing goes round it with the bend: its line is from the thing's middle.
  const aim = (end: Point | undefined, id: string | null) => {
    const item = id === null ? undefined : editor.board.get(id);
    const target = item && targetOf(item);
    return target && end && !isIn(target, end) ? target.middle : end;
  };
  const last = before.length === 1 ? aim(before[0], arrow.fromId) : before.at(-1);
  const next = after.length === 1 ? aim(after[0], arrow.toId) : after[0];
  return {
    scrolls: true,
    move({ board }) {
      const inLine =
        last && next && Geometry.line([last, next]).distanceTo(board) * editor.camera.zoom <= FLAT;
      const bend = inLine ? [] : [{ x: Math.round(board.x), y: Math.round(board.y) }];
      shape([...before, ...bend, ...after]);
      editor.show({});
    },
  };
}

function isLevel(span: readonly Point[] | undefined): boolean {
  const [from, to] = [span?.[0], span?.at(-1)];
  return !!from && !!to && Math.abs(to.x - from.x) > Math.abs(to.y - from.y);
}

/** Slides a side of an elbow, which then stays there; in line with the side past the next, it joins it. */
function slideGesture(editor: Editor, arrows: Arrows, arrow: Arrow, index: number): Gesture {
  const shape = shaping(editor, arrow.id);
  const { spans } = arrows.path(arrow);
  const corners = spans.flatMap((span, at) => (at === 0 ? span : span.slice(1)));
  const level = isLevel(spans[index]);
  const place = ({ x, y }: Point) => (level ? y : x);
  const beside = [corners[index - 1], corners[index + 2]].filter((one) => one !== undefined);
  // The path between two sides placed by hand is by hand too.
  const placedOnes = [index, ...heldSpans(arrow, spans)];
  const [first, last] = [Math.min(...placedOnes), Math.max(...placedOnes)];
  const points = placed(arrow);
  return {
    scrolls: true,
    move({ board }) {
      const near = FLAT / editor.camera.zoom;
      const to =
        beside.map(place).find((line) => Math.abs(line - place(board)) <= near) ??
        Math.round(place(board));
      const moved = corners.map((corner, at) =>
        at === index || at === index + 1
          ? { x: level ? corner.x : to, y: level ? to : corner.y }
          : corner,
      );
      const bends = moved.slice(first, last + 2);
      shape([...points.slice(0, 1), ...bends, ...points.slice(-1)]);
      editor.show({});
    },
  };
}

/** The spans of an elbow that lie where a person placed them. */
function heldSpans(arrow: Arrow, spans: readonly (readonly Point[])[]): number[] {
  const bends = placed(arrow).slice(1, -1);
  return spans.flatMap((span, index) => {
    const level = isLevel(span);
    const [corner] = span;
    const on = (point: Point | undefined) =>
      !!point && !!corner && Math.abs(level ? point.y - corner.y : point.x - corner.x) < 0.01;
    return bends.some((bend, at) => on(bend) && on(bends[at + 1])) ? [index] : [];
  });
}

/** An arrow without the bend, or an elbow without the sides, a double press is on; else null. */
function without(arrow: Arrow, arrows: Arrows, handle: ArrowHandle): Arrow | null {
  const points = placed(arrow);
  if (handle.kind === "bend")
    return through(
      arrow,
      points.filter((_, index) => index !== handle.index),
    );
  if (handle.kind !== "span" || arrow.route !== "elbow") return null;
  if (!heldSpans(arrow, arrows.path(arrow).spans).includes(handle.index)) return null;
  return through(arrow, [...points.slice(0, 1), ...points.slice(-1)]);
}

/** Slides a label along its arrow. */
function labelGesture(editor: Editor, arrows: Arrows, arrow: Arrow): Gesture {
  const edit = new Edit(editor, [arrow.id]);
  const { points } = arrows.path(arrow);
  return {
    move({ board }) {
      const at = Math.round(nearestAlong(points, board) * 1000) / 1000;
      edit.write((was) => {
        if (!isArrow(was) || !was.label) return was;
        const { at: _, ...label } = was.label;
        return { ...was, label: Math.abs(at - 0.5) <= MIDDLE ? label : { ...label, at } };
      });
      editor.show({});
    },
  };
}
