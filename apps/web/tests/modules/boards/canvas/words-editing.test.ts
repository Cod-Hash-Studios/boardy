import { afterEach, describe, expect, test } from "bun:test";
import { openEditor } from "@app/canvas/board-editor";
import type { Bounds } from "@app/canvas/geometry/bounds";
import type { MeasureOf } from "@app/canvas/shapes/worded";
import type { BoardObject } from "@app/types/modules/boards/dto";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { noteAt } from "../../../../src/modules/boards/canvas/board-notes";
import { PageEditing } from "../../../../src/modules/boards/canvas/page-editing";
import { WordsEditing } from "../../../../src/modules/boards/canvas/words-editing";
import type { PageChange } from "../../../../src/modules/boards/engine/changes";
import { History, RecordingStore } from "../../../../src/modules/boards/engine/history";
import { MemoryPageStore } from "../../../../src/modules/boards/engine/memory-page-store";
import type { PageNode } from "../../../../src/modules/boards/engine/page-store";

/** Each letter is half as wide as it is high. */
const measureOf: MeasureOf =
  ({ size = 20 }) =>
  (part) =>
    (part.length * size) / 2;
const FACES = { plain: { family: "p" }, hand: { family: "h" }, code: { family: "c" } };

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
  // A browser lets it go with the field; here it would be the next file's.
  document.getSelection()?.removeAllRanges();
});

const node = (id: string, object: BoardObject, more: Partial<PageNode> = {}) => ({
  ...{ id, kind: "object" as const, parentId: null, depth: 0, name: "", color: null },
  ...{ object, x: 0, y: 0, w: 100, h: 60 },
  ...more,
});

function setUp() {
  const nodes: PageNode[] = [
    node("card", { kind: "shape", shape: "rectangle", fill: "#ffffff" }),
    node("text", { kind: "note", text: "one two" }, { x: 300, w: 70, h: 23 }),
    node(
      "line",
      {
        ...{
          kind: "arrow",
          points: [
            { x: 0, y: 0 },
            { x: 200, y: 0 },
          ],
        },
        ...{ fromId: null, toId: null },
      },
      { x: 600, w: 200, h: 0 },
    ),
  ];
  const page = new MemoryPageStore({
    ...{ pageId: "page", revision: 1, screens: new Map() },
    nodes: new Map(nodes.map((one) => [one.id, one])),
  });
  const recording = new RecordingStore(page, new History("page"));
  const batches: (readonly PageChange[])[] = [];
  const apply = recording.apply.bind(recording);
  recording.apply = (changes) => {
    batches.push(changes);
    return apply(changes);
  };
  const host = document.createElement("div");
  host.tabIndex = 0;
  document.body.append(host);
  const editing = new PageEditing(recording);
  let made = 0;
  const opened = openEditor({
    store: editing.store,
    newId: () => `new-${++made}`,
    names: { zone: "Zone", section: "Section" },
  });
  editing.attach(opened.editor);
  const told: string[] = [];
  let isWritten = true;
  const words = new WordsEditing({
    ...{ host, editor: opened.editor, faces: FACES, label: "Words" },
    ruler: { measureOf, baselineOf: () => 0, laidBaselineOf: () => 0 },
    look: () => ({ size: 28 }),
    inkOf: () => "#000000",
    onTyping: (isTyped) => editing.type(isTyped),
    onTyped: (id) => told.push(`typed ${id}`),
    isWritten: () => isWritten,
    heldOf: (id) => editing.heldOf(id),
    onSetApart: () => told.push("set apart"),
    onChange: () => {},
  });
  closing.push(() => {
    words.destroy();
    editing.close();
    opened.close();
    host.remove();
  });
  const open = (id: string) => {
    const item = editing.store.get(id);
    if (item?.typeName !== "object" || item.kind === "draw" || item.kind === "image")
      throw new Error(`${id} has no words`);
    words.open(item);
  };
  const root = () => {
    const field = host.querySelector<HTMLElement>("[contenteditable=true]");
    if (!field) throw new Error("No words are being written");
    return field;
  };
  /** As the browser types: the letters where the selection is, in the node it is in. */
  const type = (text: string) => {
    for (const letter of text) {
      const selection = document.getSelection();
      if (!selection) throw new Error("Nothing is selected");
      const range = selection.getRangeAt(0);
      range.deleteContents();
      const written = document.createTextNode(letter);
      range.insertNode(written);
      selection.setBaseAndExtent(written, 1, written, 1);
      root().dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    }
  };
  const key = (name: string, more: KeyboardEventInit = {}) =>
    root().dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more }),
    );
  const line = () =>
    root().dispatchEvent(
      new InputEvent("beforeinput", { inputType: "insertParagraph", cancelable: true }),
    );
  const objectOf = (id: string) => page.read().nodes.get(id)?.object ?? null;
  return {
    ...{ page, recording, batches, editing, editor: opened.editor, words, host, told },
    ...{ open, root, type, key, line, objectOf },
    draws: (drawn: boolean) => {
      isWritten = drawn;
    },
  };
}

describe("words written on the board", () => {
  test("a text begun is on the board once it says something, and is one write and one undo", async () => {
    const { words, type, line, key, batches, objectOf, recording, page, editor, host } = setUp();
    words.write({ x: 10.4, y: 500 });
    key("Escape");
    words.write({ x: 10.4, y: 500 });
    type("Été");
    line();
    type("été");
    await Promise.resolve();
    expect(batches).toEqual([]);
    key("Escape");
    expect(batches.map((batch) => batch.map(({ type: what }) => what))).toEqual([["node.create"]]);
    const [id = ""] = [...editor.selection.ids];
    expect(objectOf(id)).toMatchObject({ kind: "note", text: "Été\nété", size: 28 });
    expect(page.read().nodes.get(id)).toMatchObject({ x: 10, y: 500, w: 42 });
    expect(document.activeElement === host).toBe(true);
    await recording.undo(undefined, () => new Set());
    expect(page.read().nodes.has(id)).toBe(false);
  });

  test("all the words are taken at first: what is typed replaces them, and a text emptied goes", () => {
    const { open, type, key, objectOf, page, root } = setUp();
    open("text");
    type("three");
    key("Escape");
    expect(objectOf("text")).toMatchObject({ text: "three" });
    expect(page.read().nodes.get("text")).toMatchObject({ x: 300, y: 0, w: 50, h: 23 });
    open("text");
    root().replaceChildren();
    root().dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContent" }));
    key("Escape");
    expect(page.read().nodes.has("text")).toBe(false);
  });

  test("a shape grows for its words, an arrow wears them, and neither changes for none", () => {
    const { open, type, key, objectOf, page, batches } = setUp();
    open("card");
    key("Escape");
    open("text");
    key("Escape");
    expect(batches).toEqual([]);
    open("card");
    type("some words that take lines");
    key("Escape");
    expect(objectOf("card")).toMatchObject({ text: "some words that take lines" });
    expect(page.read().nodes.get("card")?.h).toBeGreaterThan(60);
    open("line");
    type("yes");
    key("Escape");
    expect(objectOf("line")).toMatchObject({ label: { text: "yes" } });
    expect(batches).toHaveLength(2);
  });

  test("the field stays, out of reach, until the board draws its words", () => {
    const { open, type, key, words, host, draws } = setUp();
    draws(false);
    open("card");
    type("a");
    key("Escape");
    words.place();
    const left = host.querySelector<HTMLElement>("[data-board-words]");
    expect([left?.contentEditable, left?.getAttribute("aria-hidden")]).toEqual(["false", "true"]);
    draws(true);
    words.place();
    expect(host.childElementCount).toBe(0);
  });

  test("a sticky note is put beside what is there, ready to write on, one change with its words", async () => {
    const { words, editor, type, key, page, batches, objectOf } = setUp();
    const isTaken = (box: Bounds) => editor.board.near(box).length > 0;
    words.add(noteAt("sticky", { x: 50, y: 40 }, "note", isTaken));
    await Promise.resolve();
    expect(batches).toEqual([]);
    type("to do");
    key("Escape");
    expect(batches).toHaveLength(1);
    expect(page.read().nodes.get("note")).toMatchObject({ x: 382, y: -40, w: 200, h: 160 });
    expect(objectOf("note")).toMatchObject({ text: "to do", align: "start", fill: "#ffe58f" });
    words.add(noteAt("tag", { x: 50, y: 900 }, "tag", isTaken));
    key("Escape");
    expect(page.read().nodes.get("tag")).toMatchObject({ x: -20, y: 880, w: 140, h: 40 });
  });

  test("its own undo goes back over what was typed, and never the board's", () => {
    const { open, type, line, key, root } = setUp();
    open("text");
    type("a");
    line();
    key("z", { ctrlKey: true, code: "KeyZ" });
    expect(root().textContent).toBe("a");
    key("z", { ctrlKey: true, code: "KeyZ" });
    expect(root().textContent).toBe("one two");
    key("y", { ctrlKey: true, code: "KeyY" });
    expect(root().textContent).toBe("a");
  });
});

test("a paste too long is cut between two characters, never inside one", () => {
  const { open, root, key, objectOf } = setUp();
  open("text");
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  const text = `a${"\u{1F600}".repeat(BOARD_LIMITS.noteText)}`;
  root().dispatchEvent(Object.assign(paste, { clipboardData: { getData: () => text } }));
  key("Escape");
  const object = objectOf("text");
  const kept = object?.kind === "note" ? object.text : "";
  expect([kept.length, kept.isWellFormed()]).toEqual([BOARD_LIMITS.noteText - 1, true]);
});

test("words pasted on the board are a text of it, its first letter there, its blank edges left out", async () => {
  const { words, editor, objectOf, recording } = setUp();
  editor.take("pencil");
  words.paste("\n\n  Un panier\r\nvide  \n", { x: 40.4, y: 900 });
  expect(words.field === null).toBe(true);
  const [id = ""] = editor.selection.ids;
  expect(editor.board.get(id)).toMatchObject({ x: 40, y: 900, w: 154, text: "  Un panier\nvide" });
  await Promise.resolve();
  expect(objectOf(id)).toMatchObject({ kind: "note", size: 28, text: "  Un panier\nvide" });
  await recording.undo(undefined, () => new Set());
  expect(objectOf(id)).toBeNull();
  words.paste(" \n ", { x: 0, y: 0 });
  expect([...editor.selection.ids]).toEqual([]);
});

test("a key let go in the field is told to the page, which waits for it to write", () => {
  const { open, root } = setUp();
  open("text");
  let heard = 0;
  const hear = () => heard++;
  window.addEventListener("keyup", hear);
  root().dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
  window.removeEventListener("keyup", hear);
  expect(heard).toBe(1);
});

describe("someone else at the same object", () => {
  const redraw = (id: string, object: BoardObject): PageChange[] => [
    { type: "node.redraw", id, object },
  ];

  test("words they changed meanwhile stay theirs, and mine are a text of their own, said", async () => {
    const { open, type, key, page, told, objectOf, editor } = setUp();
    open("text");
    type("mine");
    page.apply(redraw("text", { kind: "note", text: "theirs" }));
    await Promise.resolve();
    expect(told).toContain("set apart");
    type("!");
    key("Escape");
    const [id = ""] = [...editor.selection.ids];
    expect([objectOf("text"), objectOf(id)]).toMatchObject([{ text: "theirs" }, { text: "mine!" }]);
  });

  test("an object they removed leaves my words in a text where it was", async () => {
    const { open, type, key, page, told, objectOf, editor } = setUp();
    open("card");
    type("mine");
    page.apply([{ type: "node.remove", id: "card" }]);
    await Promise.resolve();
    expect(told).toContain("set apart");
    key("Escape");
    const [id = ""] = [...editor.selection.ids];
    expect(objectOf(id)).toMatchObject({ kind: "note", text: "mine" });
    expect(page.read().nodes.has("card")).toBe(false);
  });

  test("what they change beside the words is kept with mine, and their words are read until I type", async () => {
    const { open, type, key, page, told, objectOf, root } = setUp();
    open("text");
    page.apply(redraw("text", { kind: "note", text: "new" }));
    await Promise.resolve();
    expect(root().textContent).toBe("new");
    type("er");
    page.apply([
      { type: "node.move", id: "text", x: 900, y: 40 },
      { type: "node.recolor", id: "text", color: "#ff0000" },
    ]);
    await Promise.resolve();
    key("Escape");
    expect(told).not.toContain("set apart");
    expect(objectOf("text")).toMatchObject({ text: "newer" });
    expect(page.read().nodes.get("text")).toMatchObject({ x: 900, y: 40, color: "#ff0000" });
  });

  test("a look they gave the words is theirs alone, and never laid on the ones I typed", async () => {
    const { open, type, key, page, told, objectOf, editor } = setUp();
    open("text");
    type("mine");
    const marks = [{ from: 4, to: 7, bold: true as const }];
    page.apply(redraw("text", { kind: "note", text: "one two", marks }));
    await Promise.resolve();
    expect(told).toContain("set apart");
    key("Escape");
    const [id = ""] = [...editor.selection.ids];
    expect(objectOf("text")).toEqual({ kind: "note", text: "one two", marks });
    expect(objectOf(id)).toMatchObject({ text: "mine" });
  });

  test("words they changed keep the size they gave them, whatever I typed took", async () => {
    const { open, type, line, key, page } = setUp();
    open("text");
    type("a");
    line();
    type("b");
    page.apply(redraw("text", { kind: "note", text: "theirs" }));
    await Promise.resolve();
    key("Escape");
    expect(page.read().nodes.get("text")).toMatchObject({ w: 70, h: 23 });
  });

  test("a shape they made higher meanwhile stays so under my words", async () => {
    const { open, type, key, page, told, objectOf } = setUp();
    open("card");
    type("mine");
    page.apply([{ type: "node.resize", id: "card", x: 0, y: 0, w: 100, h: 300 }]);
    await Promise.resolve();
    type("!");
    key("Escape");
    expect(told).not.toContain("set apart");
    expect(objectOf("card")).toMatchObject({ text: "mine!" });
    expect(page.read().nodes.get("card")).toMatchObject({ w: 100, h: 300 });
  });

  test("one they removed before I typed is let go without a word", async () => {
    const { open, page, told, host } = setUp();
    open("text");
    page.apply([{ type: "node.remove", id: "text" }]);
    await Promise.resolve();
    expect([host.childElementCount, told.at(-1)]).toEqual([0, "typed null"]);
  });
});
