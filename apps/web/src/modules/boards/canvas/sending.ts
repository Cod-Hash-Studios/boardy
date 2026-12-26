import { homesOf } from "@app/canvas/frames/homes";
import type { Point } from "@app/canvas/geometry/bounds";
import type { BoardItem } from "@app/canvas/model/board-item";
import { RecordStore } from "@app/canvas/model/record-store";
import { Board } from "@app/canvas/tools/board";
import type { Editor } from "@app/canvas/tools/editor";
import { movedBy } from "@app/canvas/tools/transform";
import type { PageSnapshot } from "../engine/page-store";

/** What of a page goes to another of its board, and where it lands there (BRD-72). */

/** A thing and its place on a page, as the page keeps it. */
export interface Placed {
  id: string;
  /** The zone or section that holds it; `null` on the page itself, a drawing seen in one included. */
  parentId: string | null;
  x: number;
  y: number;
}

type Boxed = Placed & { w: number; h: number };

/** Things of a page landing on the one shown. */
export interface Sending {
  from: string;
  were: readonly Placed[];
  are: readonly Placed[];
}

/**
 * What the selection sends: what hands may change of it, and the drawings that lie in it though the
 * page has them on itself. What it holds goes along, unnamed.
 */
export function goingWith(editor: Editor, page: PageSnapshot): Boxed[] {
  const { board } = editor;
  const roots = new Set(editor.free().map(({ id }) => id));
  return board.items(board.withHeld(roots)).flatMap(({ id, typeName }) => {
    const thing = page.nodes.get(id) ?? page.screens.get(id);
    if (!thing) return [];
    const { parentId, x, y, w, h } = thing;
    const isLoose = typeName === "object" && parentId === null;
    return roots.has(id) || isLoose ? [{ id, parentId, x, y, w, h }] : [];
  });
}

/**
 * Where they land on the page an editor shows, moved by `by`: each in the section it then lies in, as
 * what a hand drops there does. `held`: what they are and hold, but for screens.
 */
export function landingOf(
  editor: Editor,
  things: readonly Boxed[],
  held: readonly BoardItem[],
  by: Point,
): Placed[] {
  const known = new Set(held.map(({ id }) => id));
  const screens = things.flatMap(({ id, x, y, w, h }): BoardItem[] =>
    known.has(id) ? [] : [{ typeName: "screen", id, name: "", parentId: null, x, y, w, h }],
  );
  const store = new RecordStore<BoardItem>();
  const arriving = [...held, ...screens].map((item) => movedBy(item, by));
  store.transact(() => store.put([...editor.store.values(), ...arriving]));
  const homes = homesOf(
    new Board(store),
    things.map(({ id }) => id),
  );
  return things.map(({ id, x, y }) => ({
    id,
    parentId: homes.get(id) ?? null,
    x: x + by.x,
    y: y + by.y,
  }));
}
