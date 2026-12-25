import { afterEach, describe, expect, test } from "bun:test";
import { openEditor } from "@app/canvas/board-editor";
import type { BoardItem } from "@app/canvas/model/board-item";
import type { Editor } from "@app/canvas/tools/editor";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { listenClipboard } from "../../../../src/modules/boards/canvas/clipboard";
import { PageEditing } from "../../../../src/modules/boards/canvas/page-editing";
import { History, RecordingStore } from "../../../../src/modules/boards/engine/history";
import { MemoryPageStore } from "../../../../src/modules/boards/engine/memory-page-store";

const CLIP = "application/x-boardy";
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

/** A page of a board, open. */
function open({ mayWrite = true, at = { x: 0, y: 0 } } = {}) {
  const host = document.createElement("div");
  host.tabIndex = 0;
  document.body.append(host);
  const page = new MemoryPageStore({
    pageId: crypto.randomUUID(),
    revision: 1,
    nodes: new Map(),
    screens: new Map(),
  });
  const recording = new RecordingStore(page, new History("page"));
  const editing = new PageEditing(recording);
  const opened = openEditor({
    store: editing.store,
    newId: () => crypto.randomUUID(),
    names: { zone: "Zone", section: "Section" },
    followers: [editing.keepScreens],
  });
  const { editor } = opened;
  editing.attach(editor);
  const files: string[] = [];
  const texts: string[] = [];
  const stop = listenClipboard(host, {
    editor,
    mayWrite: () => mayWrite,
    at: () => at,
    onFiles: (sent) => files.push(...sent.map(({ name }) => name)),
    onText: (text) => texts.push(text),
  });
  const close = () => {
    stop();
    editing.close();
    opened.close();
    host.remove();
  };
  closing.push(close);
  return { host, page, recording, editor, files, texts, close };
}

/** The browser's event, over a clipboard kept from one to the next. */
function send(
  type: "copy" | "cut" | "paste",
  data = new DataTransfer(),
  target: Node = document.body,
) {
  const event = new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return { data, taken: event.defaultPrevented };
}
const settled = () => new Promise<void>((done) => queueMicrotask(done));

const ids = { zone: "", inner: "", note: "", box: "", free: "", arrow: "", out: "" };
for (const key of Object.keys(ids)) Object.assign(ids, { [key]: crypto.randomUUID() });
const own = { color: null, x: 0, y: 0, w: 100, h: 100 };
const object = { ...own, typeName: "object" } as const;
/** A zone that holds a section, a note in it grouped with a shape; an arrow from the note to it, one out of it. */
const drawn: BoardItem[] = [
  { ...own, typeName: "section", id: ids.zone, parentId: null, name: "Z", w: 1000, h: 1000 },
  {
    ...own,
    typeName: "section",
    id: ids.inner,
    parentId: ids.zone,
    name: "S",
    x: 100,
    y: 100,
    w: 600,
    h: 600,
  },
  {
    ...object,
    kind: "note",
    text: "Panier",
    id: ids.note,
    parentId: ids.inner,
    x: 150,
    y: 150,
    group: ["g"],
    angle: 10,
  },
  {
    ...object,
    kind: "shape",
    shape: "diamond",
    id: ids.box,
    parentId: ids.inner,
    x: 400,
    y: 150,
    group: ["g"],
    locked: true,
  },
  { ...object, kind: "shape", shape: "ellipse", id: ids.free, parentId: null, x: 3000 },
  {
    ...object,
    kind: "arrow",
    id: ids.arrow,
    parentId: ids.inner,
    x: 250,
    y: 200,
    w: 150,
    h: 0,
    points: [
      { x: 0, y: 0 },
      { x: 150, y: 0 },
    ],
    fromId: ids.note,
    toId: ids.box,
  },
  {
    ...object,
    kind: "arrow",
    id: ids.out,
    parentId: ids.zone,
    x: 250,
    y: 900,
    w: 100,
    h: 0,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
    fromId: ids.note,
    toId: ids.free,
  },
];
const draw = async (editor: Editor) => {
  editor.step(() => editor.write(drawn));
  await settled();
};
const added = (page: MemoryPageStore) =>
  [...page.read().nodes.values()].filter(({ id }) => !drawn.some((one) => one.id === id));

describe("what a hand copies, cuts and pastes", () => {
  test("a section goes to another board whole, its middle at the pointer, its ties its own", async () => {
    const from = open();
    await draw(from.editor);
    from.editor.select([ids.zone]);
    const { data, taken } = send("copy");
    expect(taken).toBe(true);
    expect(data.getData("text/plain")).toBe("Panier");
    from.close();
    const to = open({ at: { x: 10_000, y: 500 } });
    expect(send("paste", data).taken).toBe(true);
    await settled();
    const { nodes } = to.page.read();
    expect(nodes.size).toBe(6);
    expect(Object.values(ids).some((id) => nodes.has(id))).toBe(false);
    const items = [...to.editor.store.values()];
    const named = (name: string) =>
      items.find((one) => one.typeName === "section" && one.name === name);
    const of = (kind: string) =>
      items.filter((one) => one.typeName === "object" && one.kind === kind);
    const [zone, inner, note, box] = [named("Z"), named("S"), of("note")[0], of("shape")[0]];
    expect([zone?.x, zone?.y, zone?.parentId]).toEqual([9500, 0, null]);
    expect(inner?.parentId).toBe(zone?.id);
    expect(note).toMatchObject({ parentId: inner?.id, text: "Panier", angle: 10, x: 9650, y: 150 });
    expect(box).toMatchObject({ parentId: inner?.id, locked: true });
    expect(note?.group).toHaveLength(1);
    expect(note?.group).toEqual(box?.group ?? []);
    expect(note?.group).not.toEqual(["g"]);
    const ends = of("arrow").map((one) => "fromId" in one && [one.fromId, one.toId]);
    expect(ends).toContainEqual([note?.id ?? "", box?.id ?? ""]);
    // What it was tied to stayed behind.
    expect(ends).toContainEqual([note?.id ?? "", null]);
    expect([...to.editor.selection.ids]).toEqual([zone?.id ?? ""]);
    await to.recording.undo();
    expect(to.page.read().nodes.size).toBe(0);
    await to.recording.redo();
    expect(to.page.read().nodes.size).toBe(6);
  });

  test("a part of a group is pasted out of it, in the section under the pointer", async () => {
    const { page, editor } = open({ at: { x: 800, y: 800 } });
    await draw(editor);
    editor.select([ids.note], "g");
    send("paste", send("copy").data);
    await settled();
    const [copy, ...others] = added(page);
    expect(others).toEqual([]);
    expect(copy).toMatchObject({ parentId: ids.zone, x: 750, y: 750 });
    expect(copy?.object?.group).toBeUndefined();
  });

  test("what is cut leaves the page, comes back by a paste, and each is undone alone", async () => {
    const { page, recording, editor } = open({ at: { x: 3050, y: 50 } });
    await draw(editor);
    editor.select([ids.free]);
    const { data } = send("cut");
    await settled();
    expect(page.read().nodes.has(ids.free)).toBe(false);
    send("paste", data);
    await settled();
    expect(added(page).map(({ x, y }) => [x, y])).toEqual([[3000, 0]]);
    await recording.undo();
    expect(added(page)).toEqual([]);
    await recording.undo();
    expect(page.read().nodes.has(ids.free)).toBe(true);
  });

  test("a screen is its agent's: none is copied, nor cut", async () => {
    const { page, editor } = open();
    const place = { x: 0, y: 0, w: 200, h: 300 };
    editor.store.transact(
      () =>
        editor.store.put([
          { typeName: "screen", id: "home", name: "Home", parentId: null, ...place },
        ]),
      "remote",
    );
    editor.select(["home"]);
    expect(send("cut").taken).toBe(false);
    expect(editor.store.get("home")?.x).toBe(0);
    expect(page.read().nodes.size).toBe(0);
  });

  test("a section that holds a screen stays where it is once cut, the rest leaves", async () => {
    const { page, editor } = open();
    const place = { x: 0, y: 0, w: 200, h: 300 };
    editor.store.transact(
      () =>
        editor.store.put([
          ...drawn,
          { typeName: "screen", id: "home", name: "Home", parentId: ids.inner, ...place },
        ]),
      "remote",
    );
    editor.select([ids.zone, ids.free]);
    expect(send("cut").taken).toBe(true);
    await settled();
    expect([ids.zone, ids.inner, "home"].map((id) => editor.store.get(id)?.id)).toEqual([
      ids.zone,
      ids.inner,
      "home",
    ]);
    expect(editor.store.get(ids.free)).toBeUndefined();
    expect(page.read().nodes.has(ids.free)).toBe(false);
  });

  test("an image of the clipboard is handed to who places it", () => {
    const { files } = open();
    const data = new DataTransfer();
    const file = new File(["x"], "a.png", { type: "image/png" });
    Object.defineProperty(data, "files", { value: [file] });
    expect(send("paste", data).taken).toBe(true);
    expect(files).toEqual(["a.png"]);
  });

  test("a drawing copied as its SVG source is placed as an image, words about one as words", () => {
    const { files, texts } = open();
    const paste = (text: string) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      return send("paste", data).taken;
    };
    const drawing = `<svg width="24" height="24" xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>`;
    expect(paste(`${drawing}\n`)).toBe(true);
    expect(paste(`<?xml version="1.0"?>\n${drawing}`)).toBe(true);
    expect([files, texts]).toEqual([["drawing.svg", "drawing.svg"], []]);
    paste("<svg> est la balise d'un dessin");
    expect([files.length, texts.length]).toEqual([2, 1]);
  });

  test("plain words are pasted as words, but not those a board's own copy says too", async () => {
    const { page, editor, texts } = open();
    await draw(editor);
    const data = new DataTransfer();
    data.setData("text/plain", " \n");
    expect(send("paste", data).taken).toBe(false);
    data.setData("text/plain", "Panier vide");
    expect(send("paste", data).taken).toBe(true);
    expect(texts).toEqual(["Panier vide"]);
    editor.select([ids.note]);
    expect(send("paste", send("copy").data).taken).toBe(true);
    await settled();
    expect(texts).toEqual(["Panier vide"]);
    expect(added(page).length).toBe(1);
  });

  test("a field keeps its own clipboard, and who only looks pastes nothing", async () => {
    const looked = open({ mayWrite: false });
    const data = new DataTransfer();
    data.setData(CLIP, JSON.stringify([]));
    expect(send("paste", data).taken).toBe(false);
    looked.close();
    const { page, editor } = open();
    await draw(editor);
    editor.select([ids.free]);
    const field = document.createElement("input");
    document.body.append(field);
    closing.push(() => field.remove());
    expect(send("copy", data, field).taken).toBe(false);
    expect(send("paste", send("copy").data, field).taken).toBe(false);
    expect(added(page)).toEqual([]);
  });

  test("a clipboard of more than a page holds is left alone", async () => {
    const { page } = open();
    const data = new DataTransfer();
    const made = { ...own, op: "create", kind: "zone", name: "" };
    const clip = Array.from({ length: BOARD_LIMITS.nodesPerPage + 1 }, () => ({
      ...made,
      id: crypto.randomUUID(),
    }));
    data.setData(CLIP, JSON.stringify(clip));
    expect(send("paste", data).taken).toBe(false);
    await settled();
    expect(page.read().nodes.size).toBe(0);
  });

  for (const clip of [
    "",
    "{",
    "null",
    '[{"op":"remove","id":"6f1d2c1e-6c1e-4f0e-9d5e-0c7a4f5b2a11"}]',
    '[{"op":"create","kind":"object","id":"x"}]',
    // Two sections each in the other.
    JSON.stringify(
      [ids.zone, ids.inner].map((id, at, both) => ({
        ...{ op: "create", kind: "section", name: "", ...own, id, parentId: both[1 - at] },
      })),
    ),
  ])
    test(`a clipboard no board wrote is left alone: ${clip.slice(0, 40)}`, async () => {
      const { page } = open();
      const data = new DataTransfer();
      data.setData(CLIP, clip);
      expect(send("paste", data).taken).toBe(false);
      await settled();
      expect(page.read().nodes.size).toBe(0);
    });
});
