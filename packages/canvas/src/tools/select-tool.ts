import type { Point } from "../geometry/bounds";
import { Geometry } from "../geometry/geometry";
import type { BoardItem } from "../model/board-item";
import { copiesOf, selectCopies } from "./copy";
import type { Editor, Selection } from "./editor";
import { marqueeGesture, moveGesture, resizeGesture, resizing, rotateGesture } from "./gestures";
import { cursorOf, type Grip, gripAt } from "./grips";
import { asRead, itselfOf, joined, slackAt, unitOf } from "./pick";
import type { Cursor, KeyInput, Pointer, Press, Tool } from "./tool";
import { movedBy, turnedBy } from "./transform";

const ARROWS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
/** What an arrow key goes by with Shift, in board pixels. */
const FAR = 10;
/** What `<` and `>` turn by, in degrees. */
const TURN = 15;

/** Selects, moves, resizes, turns and copies. */
export class SelectTool implements Tool {
  readonly id = "select";
  readonly letter = "v";
  readonly cursor: Cursor = { kind: "default" };
  /** What was last outlined, so that a pointer that stays on it makes nothing again. */
  #hovered: { readonly items: readonly BoardItem[]; readonly geometry: Geometry } | null = null;
  readonly #write: ((at: Point) => void) | undefined;

  /** `write` begins a text where the bare board, or a section's ground, is pressed twice. */
  constructor(write?: (at: Point) => void) {
    this.#write = write;
  }

  press(pointer: Pointer, editor: Editor): Press | null {
    const grip = pointer.button === 2 ? null : gripUnder(pointer, editor);
    const box = editor.interaction.selection;
    if (grip && box) {
      return {
        drag: (start) =>
          "resize" in grip
            ? resizeGesture(editor, start, grip.resize)
            : rotateGesture(editor, start, box),
      };
    }
    const item = itemUnder(pointer, editor);
    if (!item) {
      if (!pointer.shift) editor.select([]);
      if (pointer.button === 2) return null;
      return {
        click: ({ clicks, shift }) => {
          if (clicks === 2 && !shift) this.#write?.(pointer.board);
        },
        drag: (start) => marqueeGesture(editor, start),
      };
    }
    const unit = this.#unitUnder(pointer, item, editor);
    const { ids } = editor.selection;
    const has = [...unit.ids].every((id) => ids.has(id));
    if (pointer.button === 2) {
      if (!has) editor.select(unit.ids, unit.entered);
      return null;
    }
    const drag = (start: Pointer) => moveGesture(editor, start);
    if (has) {
      const others = [...ids].filter((id) => !unit.ids.has(id));
      return {
        drag,
        click: ({ shift, clicks }) => {
          if (shift) editor.select(others, editor.selection.entered);
          else editor.select(unit.ids, unit.entered);
          if (clicks !== 2 || shift) return;
          const words = unit.group === null ? item : wordsOfPair(unit.group, editor);
          if (!words) return;
          if (words.typeName === "section" && !onEdge(pointer, words, editor))
            this.#write?.(pointer.board);
          else editor.open(words, pointer.named === words.id);
        },
      };
    }
    const take = () => {
      if (pointer.shift) editor.select(joined(editor.board, ids, unit.ids), unit.entered);
      else editor.select(unit.ids, unit.entered);
    };
    // The bare ground of a section: dragged, it is a marquee among what the section holds.
    if (item.typeName === "section" && !onEdge(pointer, item, editor)) {
      if (!pointer.shift) editor.select([]);
      return { click: take, drag: (start) => marqueeGesture(editor, start) };
    }
    take();
    return { drag };
  }

  hover(pointer: Pointer, editor: Editor): void {
    const grip = gripUnder(pointer, editor);
    const angle = editor.interaction.selection?.angle ?? 0;
    const item = grip ? null : itemUnder(pointer, editor);
    const free = item && (item.typeName !== "section" || onEdge(pointer, item, editor));
    if (grip) editor.point(cursorOf(grip, angle));
    else editor.point(item && pointer.alt ? { kind: "copy" } : this.cursor);
    if (!item || !free) {
      editor.show({});
      return;
    }
    const unit = pointer.command
      ? itselfOf(item)
      : unitOf(editor.board, item, editor.selection.entered);
    if ([...unit.ids].every((id) => editor.selection.ids.has(id))) editor.show({});
    else editor.show({ hovered: this.#outline(editor.board.items(unit.ids), editor) });
  }

  key(key: KeyInput, editor: Editor): boolean {
    const arrow = ARROWS[key.key];
    if (arrow) return this.#nudge(arrow, key, editor);
    const { ids, entered } = editor.selection;
    const [first] = editor.selected();
    if (key.command) {
      if (key.key.toLowerCase() === "a") editor.select(siblings(editor), entered);
      else if (key.key.toLowerCase() === "d") duplicate(editor);
      else return false;
      return true;
    }
    if (ids.size === 0 && key.key !== "Tab") return false;
    switch (key.key) {
      case "Escape":
        if (entered !== null) editor.select(editor.board.groupOf(entered), outside(first, entered));
        else editor.select([]);
        return true;
      case "Enter":
        if (first && key.shift) climb(first, editor);
        else if (first) enter(first, editor);
        return true;
      case "Tab":
        return step(key.shift ? -1 : 1, editor);
      case "Backspace":
      case "Delete":
        editor.step(() => editor.remove(editor.free().map(({ id }) => id)));
        return true;
      case "<":
      case ">":
        return this.#turn(key.key === "<" ? -TURN : TURN, key, editor);
    }
    return false;
  }

  /** The unit a press is for; the second of two goes one group deeper, ⌘ to the item itself. */
  #unitUnder(pointer: Pointer, item: BoardItem, editor: Editor) {
    const { board, selection } = editor;
    if (pointer.command) return { ...itselfOf(item), group: null };
    const unit = unitOf(board, item, selection.entered);
    if (pointer.clicks !== 2 || unit.group === null || pointer.shift) return unit;
    const inner = unitOf(board, item, unit.group);
    // Entered by this press, it is not opened by it.
    return { ...inner, group: unit.group };
  }

  #outline(items: readonly BoardItem[], editor: Editor): Geometry {
    const was = this.#hovered;
    if (was?.items.length === items.length && was.items.every((one, at) => one === items[at])) {
      return was.geometry;
    }
    const geometries = items.map((item) => editor.board.geometry(item));
    const [only] = geometries;
    const geometry = geometries.length === 1 && only ? only : Geometry.group(geometries);
    this.#hovered = { items, geometry };
    return geometry;
  }

  /** The arrows move what is selected, and resize it with ⌘; a key held down is one step. */
  #nudge({ x, y }: Point, key: KeyInput, editor: Editor): boolean {
    const items = editor.free();
    if (items.length === 0) return false;
    if (!key.repeat) editor.history.mark();
    const far = key.shift ? FAR : 1;
    const by = { x: x * far, y: y * far };
    if (key.command) {
      const grip = { x: x === 0 ? 0 : 1, y: y === 0 ? 0 : 1 } as const;
      resizing(editor, grip)?.write(by, { ...key, shift: false }, true);
      return true;
    }
    const held = editor.board.withHeld(items.map(({ id }) => id));
    editor.write(editor.board.items(held).map((item) => movedBy(item, by)));
    return true;
  }

  #turn(degrees: number, key: KeyInput, editor: Editor): boolean {
    const box = editor.interaction.selection;
    if (!box || !turns(editor)) return false;
    if (!key.repeat) editor.history.mark();
    const about = { x: box.box.x + box.box.w / 2, y: box.box.y + box.box.h / 2 };
    editor.write(editor.free().map((item) => turnedBy(item, degrees, about)));
    return true;
  }
}

/** Whether what is selected can be turned: a section and a screen cannot. */
function turns(editor: Editor): boolean {
  return editor.selected().every(({ typeName }) => typeName === "object");
}

function gripUnder({ board }: Pointer, editor: Editor): Grip | null {
  const box = editor.interaction.selection;
  if (!box || editor.selected().some((item) => editor.board.isLocked(item))) return null;
  return gripAt(box, turns(editor), board, editor.camera.zoom);
}

export function itemUnder({ board, named }: Pointer, editor: Editor): BoardItem | null {
  const item = named === undefined ? undefined : editor.board.get(named);
  if (item && !editor.board.isLocked(item)) return item;
  return editor.board.at(board, slackAt(editor));
}

/** Whether a section is held by its name or its edge, not by its ground. */
function onEdge({ board, named }: Pointer, section: BoardItem, editor: Editor): boolean {
  if (named === section.id) return true;
  return Geometry.rectangle(section, false).distanceTo(board) <= slackAt(editor);
}

/** The words of a card made of a shape and a text in one group: it is written on as one. */
function wordsOfPair(group: string, { board }: Editor): BoardItem | null {
  const items = board.items(board.groupOf(group));
  const kinds = items.map((item) => (item.typeName === "object" ? item.kind : null));
  if (kinds.length !== 2 || !kinds.includes("shape")) return null;
  return items[kinds.indexOf("note")] ?? null;
}

/** The group a group is in, `null` for none. */
function outside(item: BoardItem | undefined, group: string): string | null {
  const groups = item?.group ?? [];
  return groups[groups.indexOf(group) + 1] ?? null;
}

function enter(item: BoardItem, editor: Editor): void {
  const { board, selection } = editor;
  const unit = unitOf(board, item, selection.entered);
  const words = unit.group === null ? null : wordsOfPair(unit.group, editor);
  if (words) {
    editor.open(words);
    return;
  }
  if (unit.group !== null && selection.ids.has(item.id)) {
    const inner = unitOf(board, item, unit.group);
    editor.select(inner.ids, inner.entered);
    return;
  }
  const [held] = ordered(board.items(board.heldBy(item.id)), editor);
  if (held) editor.select(unitOf(board, held, null).ids);
  else editor.open(item);
}

function climb(item: BoardItem, editor: Editor): void {
  const { board, selection } = editor;
  if (selection.entered !== null) {
    editor.select(board.groupOf(selection.entered), outside(item, selection.entered));
  } else if (item.parentId !== null) editor.select([item.parentId]);
}

/** Selects the next thing beside the one selected, in reading order; with none, the first. */
function step(by: 1 | -1, editor: Editor): boolean {
  const { board, selection } = editor;
  const all = ordered(board.items(siblings(editor)), editor);
  // A group is one stop, where its first is.
  const stops: Selection[] = [];
  const seen = new Set<string>();
  for (const item of all) {
    if (seen.has(item.id)) continue;
    const unit = unitOf(board, item, selection.entered);
    for (const id of unit.ids) seen.add(id);
    stops.push(unit);
  }
  const at = stops.findIndex(({ ids }) => [...ids].some((id) => selection.ids.has(id)));
  const stop = stops[at === -1 && by === -1 ? stops.length - 1 : at + by];
  // Past the last one the key is the page's again: the board never keeps the focus.
  if (!stop) {
    editor.select([]);
    return false;
  }
  editor.select(stop.ids, stop.entered);
  return true;
}

/** What is beside the selection: in the group entered, in the same section, or on the page itself. */
function siblings(editor: Editor): string[] {
  const { board, selection } = editor;
  const [first] = editor.selected();
  const ids =
    selection.entered === null
      ? board.heldBy(first?.parentId ?? null)
      : board.groupOf(selection.entered);
  return board
    .items(ids)
    .filter((item) => !board.isLocked(item))
    .map(({ id }) => id);
}

function ordered(items: readonly BoardItem[], { board }: Editor): BoardItem[] {
  const free = items.filter((item) => !board.isLocked(item));
  return asRead(free, (item) => board.geometry(item).bounds);
}

/** Copies the selection beside itself, and selects the copies. */
function duplicate(editor: Editor): void {
  const roots = editor.free();
  const box = editor.board.boundsOf(roots);
  if (!box) return;
  const ids = roots.map(({ id }) => id);
  const { copies, idOf } = copiesOf(editor.board, ids, editor.newId);
  const beside = { x: Math.round(box.w) + GAP, y: 0 };
  editor.step(() => editor.write(copies.map((item) => movedBy(item, beside))));
  const made = ids.flatMap((id) => idOf.get(id) ?? []);
  selectCopies(editor, made, editor.selection.entered);
}

/** Between a selection and its copy, in board pixels. */
const GAP = 40;
