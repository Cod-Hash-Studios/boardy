import {
  type Bounds,
  enclosing,
  grown,
  holds,
  meets,
  middleOf,
  type Point,
} from "../geometry/bounds";
import { Geometry } from "../geometry/geometry";
import { type BoardItem, isLine } from "../model/board-item";
import { LIMITS } from "../model/limits";
import type { Board } from "../tools/board";
import type { Editor } from "../tools/editor";
import type { Constraint } from "../tools/tool";
import { movedBy } from "../tools/transform";

/** How far past what is in hand its places are read, in CSS pixels: a few moves find them there. */
const ABOUT = 400;

/** What goes into a section as one: an item alone, or a group. */
interface Unit {
  readonly items: readonly BoardItem[];
  readonly box: Bounds;
  /** Made of lines alone, whose middle may well be over a section they only cross. */
  readonly lines: boolean;
  /** The levels of sections it is itself, 0 for none. */
  readonly levels: number;
}

/** A section something may go into, and how many hold it. */
interface Place {
  readonly section: BoardItem;
  readonly depth: number;
}

function depthOf(board: Board, item: BoardItem): number {
  let depth = 0;
  for (const _ of board.holdersOf(item)) depth++;
  return depth;
}

function levelsOf(board: Board, item: BoardItem): number {
  if (item.typeName !== "section") return 0;
  return 1 + Math.max(0, ...board.items(board.heldBy(item.id)).map((one) => levelsOf(board, one)));
}

/** A group none of whose others move keeps its place: one of it alone never leaves it for a section. */
function unitsOf(board: Board, roots: ReadonlySet<string>): Unit[] {
  const units: Unit[] = [];
  const seen = new Set<string>();
  for (const item of board.items(roots)) {
    if (seen.has(item.id)) continue;
    const group = item.group?.at(-1);
    const ids = group === undefined ? [item.id] : [...board.groupOf(group)];
    for (const id of ids) seen.add(id);
    const items = board.items(ids);
    const box = board.boundsOf(items);
    if (!box || ids.some((id) => !roots.has(id))) continue;
    const levels = Math.max(...items.map((one) => levelsOf(board, one)));
    units.push({ items, box, lines: items.every(isLine), levels });
  }
  return units;
}

function areaOf({ w, h }: Bounds): number {
  return w * h;
}

/** Whether a unit lies in a section: its middle does, or the whole of a line. */
function liesIn({ box, lines, levels }: Unit, section: Bounds): boolean {
  if (lines) return holds(section, box);
  const { x, y } = middleOf(box);
  const { x: left, y: top, w, h } = section;
  if (x < left || y < top || x >= left + w || y >= top + h) return false;
  // What is drawn round a section is not in it.
  return levels > 0 ? areaOf(box) < areaOf(section) : !holds(box, section);
}

/** The box about the middle of each. */
function middlesOf(units: readonly Unit[]): Bounds | null {
  return enclosing(units.map(({ box }) => ({ ...middleOf(box), w: 0, h: 0 })));
}

/** The sections of a part of the board something may go into; none that moves with it. */
function placesOf(board: Board, area: Bounds, moving: ReadonlySet<string>): Place[] {
  return board.near(area, moving).flatMap((section) => {
    if (section.typeName !== "section" || board.isLocked(section)) return [];
    return { section, depth: depthOf(board, section) };
  });
}

/**
 * The deepest section a unit lies in that has room below it for the levels it brings. Of two as deep,
 * the one it is in already, so that a touch never takes it out; else the smaller.
 */
function homeOf(unit: Unit, places: readonly Place[]): BoardItem | null {
  const present = unit.items[0]?.parentId;
  const isBetter = (a: Place, b: Place) => {
    if (a.depth !== b.depth) return a.depth > b.depth;
    if (a.section.id === present || b.section.id === present) return a.section.id === present;
    const larger = areaOf(a.section) - areaOf(b.section);
    return larger === 0 ? a.section.id < b.section.id : larger < 0;
  };
  let best: Place | null = null;
  for (const place of places) {
    if (unit.levels > 0 && place.depth + unit.levels > LIMITS.depth) continue;
    if (liesIn(unit, place.section) && (!best || isBetter(place, best))) best = place;
  }
  return best?.section ?? null;
}

function putIn(editor: Editor, homes: ReadonlyMap<string, string | null>): void {
  const changed = editor.board.items(homes.keys()).flatMap((item) => {
    const parentId = homes.get(item.id) ?? null;
    return item.parentId === parentId ? [] : { ...item, parentId };
  });
  if (changed.length > 0) editor.write(changed);
}

/**
 * The section each of these now lies in, or `null` for the page. What they hold goes with them, and
 * one that keeps its place is not named.
 */
export function homesOf(board: Board, ids: Iterable<string>): Map<string, string | null> {
  const roots = board.roots(new Set(ids));
  const units = unitsOf(board, roots);
  const middles = middlesOf(units);
  const places = middles ? placesOf(board, middles, board.withHeld(roots)) : [];
  return new Map(
    units.flatMap((unit) => {
      const home = homeOf(unit, places)?.id ?? null;
      return unit.items.map(({ id }): [string, string | null] => [id, home]);
    }),
  );
}

/** Gives each of these the section it now lies in, or the page. */
export function settle(editor: Editor, ids: Iterable<string>): void {
  putIn(editor, homesOf(editor.board, ids));
}

/** Takes into a section just drawn what lies in it, but for what a section as deep holds already. */
export function adopt(editor: Editor, section: BoardItem): void {
  const { board } = editor;
  const depth = depthOf(board, section);
  const holders = new Set([...board.holdersOf(section)].map(({ id }) => id));
  const beside = board.near(section).filter((item) => {
    if (item.id === section.id || holders.has(item.id) || board.isLocked(item)) return false;
    return depthOf(board, item) <= depth;
  });
  const roots = board.roots(new Set(beside.map(({ id }) => id)));
  const units = unitsOf(board, roots).filter(
    (unit) => liesIn(unit, section) && (unit.levels === 0 || depth + unit.levels <= LIMITS.depth),
  );
  putIn(editor, new Map(units.flatMap(({ items }) => items.map(({ id }) => [id, section.id]))));
}

/**
 * What is dropped goes into the section it lies in, outlined meanwhile, or out onto the page. The
 * last of the constraints: it reads where the others make the gesture land.
 */
export const landing: Constraint = ({ kind, ids }, editor) => {
  const { board } = editor;
  if (kind !== "move") {
    return {
      // An arrow by its end, and what is drawn: a section's own tool says what goes in what.
      drop() {
        const drawn = (item: BoardItem) => item.parentId === null && item.typeName !== "section";
        const shaped = board.items(ids).filter((item) => isLine(item) || drawn(item));
        settle(
          editor,
          shaped.map(({ id }) => id),
        );
      },
    };
  }
  const roots = board.roots(ids);
  const starts = board.items(roots);
  const units = unitsOf(board, roots);
  const middles = middlesOf(units);
  /** About the hand: read again once it is out of there, or what it does not hold changed. */
  let read: {
    readonly age: number;
    readonly about: Bounds;
    readonly places: readonly Place[];
  } | null = null;
  return {
    adjust(delta) {
      if (!middles) return null;
      const under = shifted(middles, delta);
      const age = board.ageOf(ids);
      if (read?.age !== age || !holds(read.about, under)) {
        const about = grown(under, ABOUT / editor.camera.zoom);
        read = { age, about, places: placesOf(board, about, ids) };
      }
      const places = read.places.filter(({ section }) => meets(section, under));
      if (places.length === 0) return null;
      const homes = new Set<BoardItem>();
      for (const unit of units) {
        const home = homeOf({ ...unit, box: shifted(unit.box, delta) }, places);
        if (home && unit.items.some(({ parentId }) => parentId !== home.id)) homes.add(home);
      }
      const outlines = [...homes].map((home) => board.geometry(home));
      return outlines.length === 0 ? null : { delta, target: Geometry.group(outlines) };
    },
    drop() {
      const landed: string[] = [];
      const joined: BoardItem[] = [];
      for (const start of starts) {
        const now = board.get(start.id);
        // Someone else put it elsewhere meanwhile: theirs stays.
        if (!now || now.parentId !== start.parentId) continue;
        landed.push(now.id);
        if (now.typeName !== "section") continue;
        // What someone else put in it meanwhile, where it was, comes along too.
        const way = { x: now.x - start.x, y: now.y - start.y };
        for (const item of board.items(board.withHeld([now.id]))) {
          if (!ids.has(item.id)) joined.push(movedBy(item, way));
        }
      }
      if (joined.length > 0) editor.write(joined);
      settle(editor, landed);
    },
  };
};

function shifted(box: Bounds, { x, y }: Point): Bounds {
  return { ...box, x: box.x + x, y: box.y + y };
}

/**
 * Settles what a command moves or adds, no gesture under way: the arrow keys, an alignment, a copy.
 * It is part of the command's own step. Called once the editor is made; returns how to stop.
 */
export function settleCommands(editor: Editor): () => void {
  return editor.store.listen(({ added, updated }, source) => {
    if (source !== "local" || editor.busy) return;
    const moved = [...added.keys()];
    for (const [id, { before, after }] of updated) {
      const placed = before.x !== after.x || before.y !== after.y;
      if (placed && before.w === after.w && before.h === after.h) moved.push(id);
    }
    if (moved.length > 0) settle(editor, moved);
  });
}
