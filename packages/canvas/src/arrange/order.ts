import { heightOf } from "../frames/stack";
import { overlaps } from "../geometry/bounds";
import type { BoardItem } from "../model/board-item";
import type { Board } from "../tools/board";
import type { Editor } from "../tools/editor";
import type { Binding } from "../tools/tool";

/** In front of all the others, behind them, or past the next one it overlaps. */
export type Restacking = "front" | "back" | "forward" | "backward";

/** Puts what is selected elsewhere in the pile of what is beside it, its own order kept, in one step. */
export function restack(editor: Editor, how: Restacking): void {
  const free = editor.free();
  const holders = new Set(free.map(({ parentId }) => parentId));
  const chosen = new Set(free.map(({ id }) => id));
  const moved = [...holders].flatMap((holder) => piled(editor.board, holder, chosen, how));
  if (moved.length > 0) editor.step(() => editor.write(moved));
}

/** What changes of what a section holds, or the page, for the chosen to go elsewhere among it. */
function piled(
  board: Board,
  holder: string | null,
  chosen: ReadonlySet<string>,
  how: Restacking,
): BoardItem[] {
  const pile = board.items(board.heldBy(holder)).sort((a, b) => board.compare(a, b));
  const lifted = pile.filter(({ id }) => chosen.has(id));
  const others = pile.filter(({ id }) => !chosen.has(id));
  const at = placeIn(others, lifted, how, board);
  if (at === null) return [];
  const next = [...others.slice(0, at), ...lifted, ...others.slice(at)];
  return next.every((item, place) => item === pile[place]) ? [] : relayered(others, lifted, at);
}

/** How many of the others will be under what is lifted, or null to leave it where it is. */
function placeIn(
  others: readonly BoardItem[],
  lifted: readonly BoardItem[],
  how: Restacking,
  board: Board,
): number | null {
  const [lowest, highest] = [lifted[0], lifted.at(-1)];
  if (!lowest || !highest) return null;
  if (how === "front") return others.length;
  const near = new Set<string>();
  for (const item of lifted) {
    const { bounds } = board.geometry(item);
    for (const other of board.near(bounds)) {
      if (overlaps(board.geometry(other).bounds, bounds)) near.add(other.id);
    }
  }
  if (how === "forward") {
    const past = others.findIndex((one) => near.has(one.id) && board.compare(one, lowest) > 0);
    return past === -1 ? null : past + 1;
  }
  const under = others.filter((one) => board.compare(one, highest) < 0);
  const last = (is: (one: BoardItem) => boolean) =>
    under.reduce((found, one, at) => (is(one) ? at : found), -1);
  // The ground of a section it lies on would hide it whole: it stops there.
  const isGround = (one: BoardItem) => one.typeName === "section" && near.has(one.id);
  const ground = lifted.some(({ typeName }) => typeName === "section") ? 0 : last(isGround) + 1;
  if (how === "back") return ground;
  const past = last(({ id }) => near.has(id));
  return past < ground ? null : past;
}

/**
 * The layers that put `lifted` over the first `at` of the others. Between two of one same layer,
 * which their size or their id orders, the fewer of those on one side are given layers too.
 */
function relayered(
  others: readonly BoardItem[],
  lifted: readonly BoardItem[],
  at: number,
): BoardItem[] {
  const [under, over] = [others[at - 1], others[at]];
  let [low, high] = [under && heightOf(under), over && heightOf(over)];
  let raised = lifted;
  if (low !== undefined && low === high) {
    const tie = low;
    const below = others.slice(0, at).filter((one) => heightOf(one) === tie);
    const above = others.slice(at).filter((one) => heightOf(one) === tie);
    if (below.length < above.length) {
      raised = [...below, ...lifted];
      const next = others[at - below.length - 1];
      low = next && heightOf(next);
    } else {
      raised = [...lifted, ...above];
      const next = others[at + above.length];
      high = next && heightOf(next);
    }
  }
  const count = raised.length;
  const from = low ?? (high ?? 0) - count - 1;
  const step = low === undefined || high === undefined ? 1 : (high - low) / (count + 1);
  return raised.map((item, place) => {
    const height = from + step * (place + 1);
    return { ...item, layer: (item.layer ?? 0) + height - heightOf(item) };
  });
}

/** On some keyboards a bracket is typed with Alt, or with Alt and Shift. */
const TYPED = [{}, { alt: true }, { alt: true, shift: true }];

/**
 * `]` and `[` to the front and to the back; with ⌘, by one, and with ⌥⌘ to the front and to the back
 * again. With ⌘ they are first the keys at the brackets' place, as every keyboard has some there.
 */
export const orderBindings: readonly Binding[] = [
  { key: "BracketRight", command: true, alt: true, run: (editor) => restack(editor, "front") },
  { key: "BracketLeft", command: true, alt: true, run: (editor) => restack(editor, "back") },
  { key: "BracketRight", command: true, run: (editor) => restack(editor, "forward") },
  { key: "BracketLeft", command: true, run: (editor) => restack(editor, "backward") },
  ...TYPED.flatMap((typed) => [
    { ...typed, key: "]", run: (editor: Editor) => restack(editor, "front") },
    { ...typed, key: "[", run: (editor: Editor) => restack(editor, "back") },
    { ...typed, key: "]", command: true, run: (editor: Editor) => restack(editor, "forward") },
    { ...typed, key: "[", command: true, run: (editor: Editor) => restack(editor, "backward") },
  ]),
];
