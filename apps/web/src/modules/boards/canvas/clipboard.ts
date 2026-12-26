import { type Bounds, enclosing, type Point } from "@app/canvas/geometry/bounds";
import type { BoardItem } from "@app/canvas/model/board-item";
import { RecordStore } from "@app/canvas/model/record-store";
import { Board } from "@app/canvas/tools/board";
import { copiesOf } from "@app/canvas/tools/copy";
import type { Editor } from "@app/canvas/tools/editor";
import { movedBy } from "@app/canvas/tools/transform";
import { nodeChangeSchema } from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { z } from "zod";
import { heldOf } from "../engine/changes";
import type { PageSnapshot } from "../engine/page-store";
import { isForBoard } from "./hands";
import { storedOf } from "./page-records";
import { goingWith, landingOf, type Sending } from "./sending";

/**
 * What a hand copies of a board, in the browser's own clipboard, so that another page, another board
 * and another tab paste it. It is held as the API takes what is made, and read back by the API's own
 * schema: anything may write a clipboard.
 */
const CLIP = "application/x-boardy";

/** What is cut with a screen in it (BRD-72): still where it was, until it is pasted. */
const CUT = "application/x-boardy-cut";

/** A whole drawing in SVG, and nothing else. */
const SVG = /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>][\s\S]*<\/svg>\s*$/i;

const clipSchema = z.array(nodeChangeSchema).max(BOARD_LIMITS.nodesPerPage);
type Clip = z.input<typeof clipSchema>;

const at = z.number();
const cutSchema = z.object({
  boardId: z.uuid(),
  pageId: z.uuid(),
  things: z
    .array(z.object({ id: z.uuid(), parentId: z.uuid().nullable(), x: at, y: at, w: at, h: at }))
    .min(1),
});
type Cut = z.infer<typeof cutSchema>;

type Made = Exclude<BoardItem, { typeName: "screen" }>;

/**
 * The selection and all it holds, but its screens: each is its agent's file, no hand makes one. What
 * ties it to what stays behind, a section, a group cut in two, an arrow's end, is let go.
 */
export function clipOf(editor: Editor): string | null {
  const { board } = editor;
  const held = board.items(board.withHeld(editor.free().map(({ id }) => id)));
  const items = held.filter((item): item is Made => item.typeName !== "screen");
  if (items.length === 0) return null;
  const ids = new Set(held.map(({ id }) => id));
  const isWhole = (group: string) => [...board.groupOf(group)].every((id) => ids.has(id));
  const clip = items.flatMap((item): Clip => {
    const { id, x, y, w, h } = item;
    const color = item.color ?? null;
    const parentId = item.parentId !== null && ids.has(item.parentId) ? item.parentId : null;
    const own = { op: "create", id, parentId, color, x, y, w, h } as const;
    const { group: all, ...hold } = heldOf(item);
    const group = all?.filter(isWhole) ?? [];
    const kept = { ...hold, ...(group.length > 0 ? { group } : {}) };
    if (item.typeName === "section") {
      const kind = parentId === null ? "zone" : "section";
      return [{ ...own, kind, name: item.name, ...kept }];
    }
    const object = storedOf({ ...item, group: undefined });
    return [{ ...own, kind: "object", object: { ...object, ...kept } }];
  });
  return JSON.stringify(clip);
}

/** Its words, for whatever else than a board it is pasted in. */
function wordsOf(editor: Editor): string {
  const { board } = editor;
  return board
    .items(board.withHeld(editor.free().map(({ id }) => id)))
    .flatMap((item) => (item.typeName === "object" && "text" in item && item.text) || [])
    .join("\n");
}

/** What a board wrote in a clipboard; nothing for what none did. */
function readAs<T>(schema: z.ZodType<T>, clip: string): T | undefined {
  try {
    return schema.safeParse(JSON.parse(clip)).data;
  } catch {
    return undefined;
  }
}

function itemsOf(clip: string): BoardItem[] {
  const data = readAs(clipSchema, clip) ?? [];
  return data.flatMap((made): BoardItem[] => {
    if (made.op !== "create") return [];
    const { id, x, y, w, h, color = null, parentId = null } = made;
    const own = { id, x, y, w, h, color, parentId };
    if (made.kind === "object") return [{ ...made.object, ...own, typeName: "object" }];
    return [{ ...own, typeName: "section", name: made.name, ...heldOf(made) }];
  });
}

/** How far a box goes for its middle to be at a point, to the unit. */
function middleTo({ x, y, w, h }: Bounds, at: Point): Point {
  return { x: Math.round(at.x - w / 2 - x), y: Math.round(at.y - h / 2 - y) };
}

/**
 * Puts copies of a clip on the board, the middle of them at a point, and selects them: one step.
 * Each then goes into the section it lies in, as what is dropped does.
 */
export function paste(editor: Editor, clip: string, at: Point): boolean {
  const store = new RecordStore<BoardItem>();
  store.transact(() => store.put(itemsOf(clip)));
  const board = new Board(store);
  // What a hand drew alone: a loop of sections hangs from nothing, and is left out.
  const roots = [...board.heldBy(null)];
  const box = board.boundsOf(board.items(roots));
  if (!box) return false;
  const by = middleTo(box, at);
  const { copies, idOf } = copiesOf(board, roots, editor.newId);
  editor.take();
  editor.step(() => editor.write(copies.map((item) => movedBy(item, by))));
  editor.select(roots.flatMap((id) => idOf.get(id) ?? []));
  return true;
}

/** Puts the middle of the selection at a point, with all it holds: one step. */
function carry(editor: Editor, to: Point): void {
  const { board } = editor;
  const free = editor.free();
  const box = board.boundsOf(free);
  if (!box) return;
  const by = middleTo(box, to);
  const moved = board.items(board.withHeld(free.map(({ id }) => id)));
  editor.step(() => editor.write(moved.map((item) => movedBy(item, by))));
}

/**
 * Pastes what was cut with a screen in it: carried to the point on the page that holds it, else sent
 * from the page it was cut on. False for another board's, pasted as copies are.
 */
function land(options: ClipboardOptions, cut: Cut, clip: string, to: Point): boolean {
  const { editor, boardId, onSent } = options;
  if (cut.boardId !== boardId) return false;
  const { things } = cut;
  const here = things.flatMap(({ id }) => (editor.store.get(id) ? id : []));
  editor.take();
  if (here.length > 0) {
    editor.select(here);
    carry(editor, to);
    return true;
  }
  const box = enclosing(things);
  if (!box) return false;
  const were = things.map(({ id, parentId, x, y }) => ({ id, parentId, x, y }));
  onSent({
    from: cut.pageId,
    were,
    are: landingOf(editor, things, itemsOf(clip), middleTo(box, to)),
  });
  return true;
}

export interface ClipboardOptions {
  readonly editor: Editor;
  readonly boardId: string;
  readonly page: () => PageSnapshot;
  readonly mayWrite: () => boolean;
  /** Where what is pasted goes. */
  readonly at: () => Point;
  readonly onFiles: (files: readonly File[], at: Point) => void;
  readonly onText: (text: string, at: Point) => void;
  /** Something was cut that stays where it is until it is pasted. */
  readonly onCut: () => void;
  /** What was cut on another page is pasted on this one. */
  readonly onSent: (sending: Sending) => void;
}

/** ⌘C, ⌘X and ⌘V over the board, by the browser's own events. Returns how to stop. */
export function listenClipboard(host: HTMLElement, options: ClipboardOptions): () => void {
  const { editor, boardId, page, mayWrite, at, onFiles, onText, onCut } = options;
  const abort = new AbortController();
  const { signal } = abort;
  /** The selection in the clipboard; `cut`, what is cut of it that no clipboard gives back. */
  const copy = (event: ClipboardEvent, cut: Cut | null = null): boolean => {
    // Words selected on the page are what the person copies.
    if (!event.clipboardData || !isForBoard(host, event) || getSelection()?.isCollapsed === false)
      return false;
    const clip = clipOf(editor);
    if (clip === null && !cut) return false;
    event.preventDefault();
    if (clip !== null) event.clipboardData.setData(CLIP, clip);
    if (cut) event.clipboardData.setData(CUT, JSON.stringify(cut));
    event.clipboardData.setData("text/plain", wordsOf(editor));
    return true;
  };
  window.addEventListener("copy", (event) => void copy(event), { signal });
  window.addEventListener(
    "cut",
    (event) => {
      if (!mayWrite()) return;
      const { board } = editor;
      const free = editor.free().map(({ id }) => id);
      if (!board.items(board.withHeld(free)).some(({ typeName }) => typeName === "screen")) {
        if (copy(event)) editor.step(() => editor.remove(free));
        return;
      }
      const things = goingWith(editor, page());
      if (copy(event, { boardId, pageId: page().pageId, things })) onCut();
    },
    { signal },
  );
  window.addEventListener(
    "paste",
    (event) => {
      const { clipboardData: data } = event;
      if (!data || !mayWrite() || !isForBoard(host, event)) return;
      const text = data.getData("text/plain");
      // « Copy as SVG », in Figma and elsewhere, gives the drawing as its own source.
      const files = SVG.test(text)
        ? [new File([text], "drawing.svg", { type: "image/svg+xml" })]
        : [...data.files];
      const cut = readAs(cutSchema, data.getData(CUT));
      const clip = data.getData(CLIP);
      if (files.length > 0) onFiles(files, at());
      else if (!(cut && land(options, cut, clip, at())) && !paste(editor, clip, at())) {
        if (text.trim() === "") return;
        onText(text, at());
      }
      event.preventDefault();
    },
    { signal },
  );
  return () => abort.abort();
}
