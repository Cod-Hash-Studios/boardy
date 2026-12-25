import type { Point } from "@app/canvas/geometry/bounds";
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
import { isForBoard } from "./hands";
import { storedOf } from "./page-records";

/**
 * What a hand copies of a board, in the browser's own clipboard, so that another page, another board
 * and another tab paste it. It is held as the API takes what is made, and read back by the API's own
 * schema: anything may write a clipboard.
 */
const CLIP = "application/x-boardy";

/** A whole drawing in SVG, and nothing else. */
const SVG = /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>][\s\S]*<\/svg>\s*$/i;

const clipSchema = z.array(nodeChangeSchema).max(BOARD_LIMITS.nodesPerPage);
type Clip = z.input<typeof clipSchema>;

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

/** What a cut takes off the page: no section that holds a screen, which no clipboard gives back. */
function leavingWith(editor: Editor): string[] {
  const { board } = editor;
  const holdsScreen = (id: string) =>
    board.items(board.withHeld([id])).some(({ typeName }) => typeName === "screen");
  return editor.free().flatMap(({ id }) => (holdsScreen(id) ? [] : id));
}

/** Its words, for whatever else than a board it is pasted in. */
function wordsOf(editor: Editor): string {
  const { board } = editor;
  return board
    .items(board.withHeld(editor.free().map(({ id }) => id)))
    .flatMap((item) => (item.typeName === "object" && "text" in item && item.text) || [])
    .join("\n");
}

/** What a clipboard holds of a board; nothing for what no board wrote. */
function itemsOf(clip: string): BoardItem[] {
  let read: unknown;
  try {
    read = JSON.parse(clip);
  } catch {
    return [];
  }
  const { data = [] } = clipSchema.safeParse(read);
  return data.flatMap((made): BoardItem[] => {
    if (made.op !== "create") return [];
    const { id, x, y, w, h, color = null, parentId = null } = made;
    const own = { id, x, y, w, h, color, parentId };
    if (made.kind === "object") return [{ ...made.object, ...own, typeName: "object" }];
    return [{ ...own, typeName: "section", name: made.name, ...heldOf(made) }];
  });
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
  const by = { x: Math.round(at.x - box.w / 2 - box.x), y: Math.round(at.y - box.h / 2 - box.y) };
  const { copies, idOf } = copiesOf(board, roots, editor.newId);
  editor.take();
  editor.step(() => editor.write(copies.map((item) => movedBy(item, by))));
  editor.select(roots.flatMap((id) => idOf.get(id) ?? []));
  return true;
}

export interface ClipboardOptions {
  readonly editor: Editor;
  readonly mayWrite: () => boolean;
  /** Where what is pasted goes. */
  readonly at: () => Point;
  readonly onFiles: (files: readonly File[], at: Point) => void;
  readonly onText: (text: string, at: Point) => void;
}

/** ⌘C, ⌘X and ⌘V over the board, by the browser's own events. Returns how to stop. */
export function listenClipboard(host: HTMLElement, options: ClipboardOptions): () => void {
  const { editor, mayWrite, at, onFiles, onText } = options;
  const abort = new AbortController();
  const { signal } = abort;
  const copy = (event: ClipboardEvent): boolean => {
    // Words selected on the page are what the person copies.
    if (!event.clipboardData || !isForBoard(host, event) || getSelection()?.isCollapsed === false)
      return false;
    const clip = clipOf(editor);
    if (clip === null) return false;
    event.preventDefault();
    event.clipboardData.setData(CLIP, clip);
    event.clipboardData.setData("text/plain", wordsOf(editor));
    return true;
  };
  window.addEventListener("copy", (event) => void copy(event), { signal });
  window.addEventListener(
    "cut",
    (event) => {
      if (mayWrite() && copy(event)) editor.step(() => editor.remove(leavingWith(editor)));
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
      if (files.length > 0) onFiles(files, at());
      else if (!paste(editor, data.getData(CLIP), at())) {
        if (text.trim() === "") return;
        onText(text, at());
      }
      event.preventDefault();
    },
    { signal },
  );
  return () => abort.abort();
}
