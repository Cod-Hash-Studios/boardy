import { type Bounds, middleOf, type Point } from "../geometry/bounds";
import { angleOf, type BoardItem } from "../model/board-item";
import { LIMITS } from "../model/limits";
import type { SelectionBox } from "../render/interaction";
import { copiesOf, selectCopies } from "./copy";
import { Edit } from "./edit";
import type { Editor } from "./editor";
import { cursorOf, type ResizeGrip, type ResizeRule, resized } from "./grips";
import { takeIn } from "./pick";
import type { Gesture, Modifiers, Pointer } from "./tool";
import { movedBy, stretched, turnedBy } from "./transform";

/** A turn with Shift goes by this many degrees. */
const TURN_STEP = 15;

function way(from: Point, to: Point): Point {
  return { x: to.x - from.x, y: to.y - from.y };
}

/** Moves the selection and all it holds; with Alt, held at any time, copies of it instead. */
export function moveGesture(editor: Editor, start: Pointer): Gesture {
  const original = { ...editor.selection };
  const roots = editor.free().map(({ id }) => id);
  let copying = start.alt;
  let hand = take();

  function take() {
    editor.show({ bare: true, box: null });
    let ids: readonly string[] = roots;
    if (copying) {
      const { copies, idOf } = copiesOf(editor.board, roots, editor.newId);
      editor.write(copies);
      ids = roots.flatMap((id) => idOf.get(id) ?? []);
    }
    if (copying) selectCopies(editor, ids, original.entered);
    else editor.select(original.ids, original.entered);
    const all = editor.board.withHeld(ids);
    const box = editor.board.boundsOf(editor.board.items(ids));
    const constraints = editor.constrain({ kind: "move", ids: all });
    return { edit: new Edit(editor, all), box, constraints };
  }

  return {
    scrolls: true,
    move(pointer) {
      if (pointer.alt !== copying) {
        copying = pointer.alt;
        editor.restart();
        hand = take();
      }
      const { box, edit, constraints } = hand;
      if (!box) return;
      const free = way(start.board, pointer.board);
      const across = Math.abs(free.x) >= Math.abs(free.y);
      // With Shift it goes straight, the way it went furthest.
      const gone = pointer.shift ? { x: across ? free.x : 0, y: across ? 0 : free.y } : free;
      const boxAt = ({ x, y }: Point): Bounds => ({ ...box, x: box.x + x, y: box.y + y });
      const delta = constraints.adjust(ontoPixels(box, gone), boxAt, pointer);
      edit.write((item) => movedBy(item, delta));
      editor.point({ kind: copying ? "copy" : "default" });
      editor.show({ bare: true, box: null });
    },
  };
}

/** The way that lands a box on a whole pixel of the board; a way of nothing stays nothing. */
function ontoPixels({ x, y }: Point, gone: Point): Point {
  const onto = (from: number, by: number) => (by === 0 ? 0 : Math.round(from + by) - from);
  return { x: onto(x, gone.x), y: onto(y, gone.y) };
}

/** Resizes the selection by a side or a corner. Null when nothing of it can be. */
export function resizing(editor: Editor, grip: ResizeGrip) {
  const items = editor.free();
  const held = editor.interaction.selection;
  if (!held?.resizes) return null;
  const { box, angle } = held;
  const keeps =
    items.some((item) => item.typeName === "object" && item.kind === "image") ||
    (items.length > 1 && items.some((item) => angleOf(item) !== 0));
  const limits = limitsOf(items);
  const edit = new Edit(
    editor,
    items.map(({ id }) => id),
  );
  const at = (delta: Point, { shift, alt }: Modifiers, whole: boolean) => {
    const rule: ResizeRule = {
      ...limits,
      keep: keeps || shift,
      centre: alt,
      whole,
      flips: items.every((item) => item.typeName === "object"),
    };
    return resized(box, angle, grip, delta, rule);
  };
  return {
    ids: new Set(items.map(({ id }) => id)),
    angle,
    corner: cornerOf(box, grip),
    boxAt: (delta: Point, keys: Modifiers): Bounds => at(delta, keys, true).box,
    write(delta: Point, keys: Modifiers, whole: boolean) {
      const next = at(delta, keys, whole);
      edit.write((item) => stretched(item, box, next));
    },
  };
}

/** Where a grip stands on a box, unturned. */
function cornerOf({ x, y, w, h }: Bounds, grip: ResizeGrip): Point {
  return { x: x + (w * (1 + grip.x)) / 2, y: y + (h * (1 + grip.y)) / 2 };
}

function limitsOf(items: readonly BoardItem[]): { min: number; max: number } {
  let [min, max] = [0, Number.POSITIVE_INFINITY];
  for (const { typeName, w, h } of items) {
    if (typeName === "object") continue;
    // One already past a limit goes no further, and is not brought back at a touch.
    min = Math.max(min, Math.min(1, LIMITS.screenMin / Math.min(w, h)));
    if (typeName === "screen") max = Math.min(max, Math.max(1, LIMITS.screenMax / Math.max(w, h)));
  }
  return { min, max };
}

export function resizeGesture(editor: Editor, start: Pointer, grip: ResizeGrip): Gesture {
  const hand = resizing(editor, grip);
  if (!hand) return { move() {} };
  const constraints = editor.constrain({ kind: "resize", ids: hand.ids, grip });
  return {
    scrolls: true,
    move(pointer) {
      const gone = way(start.board, pointer.board);
      const onto = hand.angle === 0 ? ontoPixels(hand.corner, gone) : gone;
      const delta = constraints.adjust(onto, (by) => hand.boxAt(by, pointer), pointer);
      hand.write(delta, pointer, delta === onto);
      editor.point(cursorOf({ resize: grip }, hand.angle));
      editor.show({});
    },
  };
}

/** Turns the selection about its middle; with Shift, by steps of 15°. */
export function rotateGesture(editor: Editor, start: Pointer, box: SelectionBox): Gesture {
  const items = editor.free();
  const [only] = items;
  const edit = new Edit(
    editor,
    items.map(({ id }) => id),
  );
  const about = middleOf(box.box);
  const from = Math.atan2(start.board.y - about.y, start.board.x - about.x);
  // One alone goes to steps of its own angle, several to steps from where they are.
  const was = items.length === 1 && only ? angleOf(only) : 0;
  return {
    move({ board, shift }) {
      const by = Math.atan2(board.y - about.y, board.x - about.x) - from;
      const free = was + (by * 180) / Math.PI;
      const step = shift ? TURN_STEP : 0.1;
      const degrees = Math.round(free / step) * step - was;
      edit.write((item) => turnedBy(item, degrees, about));
      const angle = box.angle + (degrees * Math.PI) / 180;
      const corner = Math.atan2(start.board.y - about.y, start.board.x - about.x);
      editor.point({ kind: "rotate", angle: corner + (degrees * Math.PI) / 180 });
      editor.show({ box: { ...box, angle } });
    },
  };
}

/** Selects what a box drawn from the press meets; with Shift, besides what was. */
export function marqueeGesture(editor: Editor, start: Pointer): Gesture {
  const was: ReadonlySet<string> = start.shift ? editor.selection.ids : new Set();
  return {
    scrolls: true,
    move({ board }) {
      const marquee = {
        x: Math.min(start.board.x, board.x),
        y: Math.min(start.board.y, board.y),
        w: Math.abs(board.x - start.board.x),
        h: Math.abs(board.y - start.board.y),
      };
      takeIn(editor, editor.board.inside(marquee), was);
      editor.show({ marquee, box: null });
    },
  };
}
