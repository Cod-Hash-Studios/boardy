import { afterEach, describe, expect, test } from "bun:test";
import { openEditor } from "@app/canvas/board-editor";
import type { BoardItem } from "@app/canvas/model/board-item";
import type { Editor } from "@app/canvas/tools/editor";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { listenClipboard } from "../../../../src/modules/boards/canvas/clipboard";
import { PageEditing } from "../../../../src/modules/boards/canvas/page-editing";
import type { Sending } from "../../../../src/modules/boards/canvas/sending";
import { History, RecordingStore } from "../../../../src/modules/boards/engine/history";
import { MemoryPageStore } from "../../../../src/modules/boards/engine/memory-page-store";
import type { PageNode, ScreenPlace } from "../../../../src/modules/boards/engine/page-store";

const CLIP = "application/x-boardy";
const BOARD = crypto.randomUUID();
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

/** A page of a board, open. */
function open({
  mayWrite = true,
  at = { x: 0, y: 0 },
  boardId = BOARD,
  nodes = new Map<string, PageNode>(),
  screens = new Map<string, ScreenPlace>(),
} = {}) {
  const host = document.createElement("div");
  host.tabIndex = 0;
  document.body.append(host);
  const page = new MemoryPageStore({
    pageId: crypto.randomUUID(),
    revision: 1,
    nodes,
    screens,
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
  const sent: Sending[] = [];
  let cuts = 0;
  const stop = listenClipboard(host, {
    editor,
    boardId,
    page: page.read,
    onCut: () => cuts++,
    onSent: (sending) => sent.push(sending),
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
  return { host, page, recording, editor, files, texts, sent, cuts: () => cuts, close };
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
const HOME = crypto.randomUUID();
const LOOSE = crypto.randomUUID();
/**
 * All of it, a screen in the inner section, and a drawing that lies in it though the page holds it
 * itself, as those drawn before a page kept their section.
 */
async function openHeld(at?: { x: number; y: number }) {
  const made = open();
  await draw(made.editor);
  const nodes = new Map(made.page.read().nodes);
  made.close();
  const note = nodes.get(ids.note);
  if (note) nodes.set(LOOSE, { ...note, id: LOOSE, parentId: null, x: 300, y: 500, w: 50, h: 50 });
  const home: ScreenPlace = {
    ...{ id: HOME, name: "Home", parentId: ids.inner, x: 120, y: 120, w: 200, h: 300 },
    ...{ url: null, previewUrl: null, version: "1", previewVersion: null, byAgent: false },
  };
  return open({ at, nodes, screens: new Map([[HOME, home]]) });
}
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

  test("a screen is its agent's: none is copied", async () => {
    const { editor } = await openHeld();
    editor.select([HOME]);
    expect(send("copy").taken).toBe(false);
  });

  test("BRD-72: what is cut with a screen in it stays, and is said to wait", async () => {
    const { editor, cuts } = await openHeld();
    const all = editor.store.size;
    editor.select([ids.zone, ids.free]);
    expect(send("cut").taken).toBe(true);
    await settled();
    expect(cuts()).toBe(1);
    expect(editor.store.size).toBe(all);
  });

  test("BRD-72: pasted on another page of the board, it goes there whole, in the section under it", async () => {
    const from = await openHeld();
    from.editor.select([ids.free, ids.inner]);
    const { data } = send("cut");
    const { pageId } = from.page.read();
    from.close();
    const to = open({ at: { x: 10_000, y: 5000 } });
    const under = crypto.randomUUID();
    const box = { x: 8000, y: 4000, w: 4000, h: 2000 };
    to.editor.step(() =>
      to.editor.write([
        { ...own, typeName: "section", id: under, parentId: null, name: "Là", ...box },
      ]),
    );
    await settled();
    expect(send("paste", data).taken).toBe(true);
    await settled();
    // From 100 to 3100 across, 0 to 700 down: its middle lands on the pointer.
    const by = { x: 8400, y: 4650 };
    expect(to.sent).toEqual([
      {
        from: pageId,
        were: [
          { id: ids.free, parentId: null, x: 3000, y: 0 },
          { id: ids.inner, parentId: ids.zone, x: 100, y: 100 },
          // Seen in the section, though the page holds it itself: it goes along, and stays so.
          { id: LOOSE, parentId: null, x: 300, y: 500 },
        ],
        are: [
          { id: ids.free, parentId: under, x: 3000 + by.x, y: by.y },
          { id: ids.inner, parentId: under, x: 100 + by.x, y: 100 + by.y },
          { id: LOOSE, parentId: null, x: 300 + by.x, y: 500 + by.y },
        ],
      },
    ]);
    // Nothing is made here: it is what comes.
    expect(to.page.read().nodes.size).toBe(1);
  });

  test("BRD-72: a screen goes alone too, out of the section that held it", async () => {
    const from = await openHeld();
    from.editor.select([HOME]);
    const { data } = send("cut");
    from.close();
    const to = open();
    expect(send("paste", data).taken).toBe(true);
    expect(to.sent.map(({ were, are }) => [were, are])).toEqual([
      [
        [{ id: HOME, parentId: ids.inner, x: 120, y: 120 }],
        [{ id: HOME, parentId: null, x: -100, y: -150 }],
      ],
    ]);
  });

  test("BRD-72: pasted on the page that holds it, it is moved there, one step", async () => {
    const { page, recording, editor, sent } = await openHeld({ x: 5000, y: 5000 });
    editor.select([HOME]);
    const { data } = send("cut");
    for (const _ of [1, 2]) {
      send("paste", data);
      await settled();
      expect(page.read().screens.get(HOME)).toMatchObject({ x: 4900, y: 4850, parentId: null });
    }
    expect(sent).toEqual([]);
    await recording.undo();
    expect(page.read().screens.get(HOME)).toMatchObject({ x: 120, y: 120, parentId: ids.inner });
  });

  test("BRD-72: pasted on another board, its sections and drawings are copied, its screens are not", async () => {
    const from = await openHeld();
    from.editor.select([ids.zone]);
    const { data } = send("cut");
    from.close();
    const to = open({ boardId: crypto.randomUUID() });
    expect(send("paste", data).taken).toBe(true);
    await settled();
    expect(to.sent).toEqual([]);
    expect([to.page.read().nodes.size, to.page.read().screens.size]).toEqual([7, 0]);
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
