import { afterEach, describe, expect, test } from "bun:test";
import { openEditor } from "@app/canvas/board-editor";
import { group, toggleLock } from "@app/canvas/frames/commands";
import type { PointerInput } from "@app/canvas/tools/tool";
import type { BoardObject } from "@app/types/modules/boards/dto";
import { wireFacet } from "../../../../src/modules/boards/api-page-store";
import type { DrawingStyle } from "../../../../src/modules/boards/canvas/board-controls";
import { noteAt } from "../../../../src/modules/boards/canvas/board-notes";
import { lookOf } from "../../../../src/modules/boards/canvas/look";
import { dragOf } from "../../../../src/modules/boards/canvas/others";
import { PageEditing } from "../../../../src/modules/boards/canvas/page-editing";
import type { PageChange } from "../../../../src/modules/boards/engine/changes";
import { History, RecordingStore } from "../../../../src/modules/boards/engine/history";
import { MemoryPageStore } from "../../../../src/modules/boards/engine/memory-page-store";
import type {
  ApplyResult,
  PageNode,
  ScreenPlace,
} from "../../../../src/modules/boards/engine/page-store";

const node = (id: string, more: Partial<PageNode>): PageNode => ({
  id,
  kind: "zone",
  parentId: null,
  depth: 0,
  name: id,
  object: null,
  color: null,
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  ...more,
});
const shape = (id: string, x: number, y: number): PageNode =>
  node(id, {
    kind: "object",
    name: "",
    object: { kind: "shape", shape: "rectangle", fill: "#ff0000" },
    x,
    y,
  });
const screen = (id: string, x: number, y: number, parentId: string | null = null): ScreenPlace => ({
  id,
  parentId,
  name: id,
  x,
  y,
  w: 200,
  h: 300,
  url: null,
  previewUrl: null,
  version: "1",
  previewVersion: null,
  byAgent: false,
});

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

/** A page, the editor over it, and a hand: a zone at 0 with a screen and a shape on it, one at 2000, a shape on neither. */
interface More {
  readonly nodes?: PageNode[];
  readonly screens?: ScreenPlace[];
  readonly newId?: () => string;
  readonly style?: DrawingStyle;
}

function setUp(more: More = {}) {
  const nodes = [
    node("left", { w: 1000, h: 1000 }),
    node("right", { x: 2000, w: 1000, h: 1000 }),
    shape("box", 600, 100),
    shape("free", 1400, 100),
    ...(more.nodes ?? []),
  ];
  const screens = [screen("home", 100, 100, "left"), ...(more.screens ?? [])];
  const page = new MemoryPageStore({
    pageId: "page",
    revision: 1,
    nodes: new Map(nodes.map((one) => [one.id, one])),
    screens: new Map(screens.map((one) => [one.id, one])),
  });
  const recording = new RecordingStore(page, new History("page"));
  const results: ApplyResult[] = [];
  const editing = new PageEditing(recording, (result) => results.push(result));
  let made = 0;
  const looks = more.style && lookOf(more.style);
  const opened = openEditor({
    ...(looks && {
      looks: {
        shape: () => looks.shape,
        line: () => looks.line,
        arrow: () => looks.arrow,
        stroke: () => looks.stroke,
      },
    }),
    store: editing.store,
    newId: more.newId ?? (() => `new-${++made}`),
    names: { zone: "Zone", section: "Section" },
    followers: [editing.keepScreens],
  });
  const { editor } = opened;
  editing.attach(editor);
  editor.setSize({ width: 4000, height: 4000 });
  closing.push(() => {
    editing.close();
    opened.close();
  });
  let time = 0;
  const at = (x: number, y: number): PointerInput => {
    time += 500;
    return { view: { x, y }, time, shift: false, alt: false, command: true };
  };
  const hand = {
    press: (x: number, y: number) => editor.press({ ...at(x, y), command: false }),
    // With ⌘, nothing snaps.
    move: (x: number, y: number) => editor.move(at(x, y)),
    release: (x: number, y: number) => editor.release(at(x, y)),
    drag: (from: readonly [number, number], to: readonly [number, number]) => {
      hand.press(...from);
      hand.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
      hand.move(...to);
      hand.release(...to);
    },
    key: (key: string) =>
      editor.key({ key, repeat: false, shift: false, alt: false, command: false }),
  };
  const theirs = (...changes: PageChange[]) => page.apply(changes);
  return { page, recording, editing, editor, hand, theirs, results };
}

const settled = () => Promise.resolve();
const placeOf = (one: { x: number; y: number } | undefined) => [one?.x, one?.y];

describe("what a hand does on the canvas, written by the page's own door", () => {
  test("a drag is one write, once it ends", async () => {
    const { page, editing, hand } = setUp();
    hand.press(1450, 150);
    hand.move(1500, 200);
    hand.move(1550, 250);
    await settled();
    expect(page.sent).toHaveLength(0);
    // Drawn where the hand has it all the same.
    expect(placeOf(editing.shown.nodes.get("free"))).toEqual([1500, 200]);
    hand.release(1550, 250);
    await settled();
    expect(page.sent).toEqual([[{ type: "node.move", id: "free", x: 1500, y: 200 }]]);
    expect(editing.shown).toEqual(page.read());
  });

  test("all that the bar draws, whatever its look, is what the API takes", async () => {
    const plain = {
      color: null,
      fill: null,
      round: false,
      dash: "solid",
      tail: "none",
      route: "straight",
    } as const;
    const rest = { head: "arrow", font: "plain", size: 20 } as const;
    const full = {
      color: "#e5484d",
      fill: "#ffe58f",
      round: true,
      dash: "dotted",
      tail: "arrow",
      route: "elbow",
    } as const;
    const widths = ["auto", 1, 2, 4, 8, 256] as const;
    for (const width of widths) {
      const style = { ...(width === "auto" ? plain : full), ...rest, width };
      const { page, editor, hand } = setUp({ style, newId: () => crypto.randomUUID() });
      const tools = ["rectangle", "ellipse", "diamond", "line", "arrow", "pencil"];
      for (const [at, tool] of tools.entries()) {
        editor.take(tool);
        hand.drag([1200, 1200 + at * 200], [1400, 1300 + at * 200]);
      }
      for (const kind of ["sticky", "tag"] as const)
        editor.step(() =>
          editor.write([noteAt(kind, { x: 1600, y: 1600 }, editor.newId(), () => false)]),
        );
      await settled();
      const drawn = page.sent.flat().filter((change) => change.type === "node.create");
      expect(drawn).toHaveLength(tools.length + 2);
      for (const change of drawn) expect(wireFacet(change, page.read())).not.toBeNull();
      const objects = drawn.map(({ node }) => node.object);
      expect(objects.some((one) => one?.kind === "shape" && one.shape === "ellipse")).toBe(true);
      expect(objects).not.toContainEqual(
        expect.objectContaining({ shape: "ellipse", round: true }),
      );
    }
  });

  test("a screen dropped in another zone goes there, in the same write", async () => {
    const { page, hand } = setUp();
    hand.drag([150, 150], [2150, 150]);
    await settled();
    expect(page.sent).toEqual([
      [
        { type: "screen.reparent", id: "home", parentId: "right" },
        { type: "screen.move", id: "home", x: 2100, y: 100 },
      ],
    ]);
  });

  test("a zone takes along all it holds, and what is drawn on it", async () => {
    const { page, editor, hand } = setUp();
    editor.select(["left"]);
    hand.drag([800, 800], [800, 2300]);
    await settled();
    const { nodes, screens } = page.read();
    expect(page.sent).toHaveLength(1);
    expect(placeOf(nodes.get("left"))).toEqual([0, 1500]);
    expect(placeOf(nodes.get("box"))).toEqual([600, 1600]);
    expect(placeOf(screens.get("home"))).toEqual([100, 1600]);
    expect(placeOf(nodes.get("free"))).toEqual([1400, 100]);
  });

  test("a screen is resized by its width alone", async () => {
    const { page, editing, editor, hand } = setUp();
    editor.select(["home"]);
    hand.drag([300, 400], [500, 700]);
    await settled();
    expect(page.sent).toEqual([
      [{ type: "screen.resize", id: "home", x: 100, y: 100, w: 400, h: 300 }],
    ]);
    expect(editing.store.get("home")?.h).toBe(300);
  });

  test("a shape turned keeps its angle, and its words with it", async () => {
    const { page, editing, editor } = setUp();
    editor.step(() => {
      const box = editing.store.get("free");
      if (box?.typeName === "object" && box.kind === "shape")
        editor.write([{ ...box, angle: 30, text: "Pay" }]);
    });
    await settled();
    const object = page.read().nodes.get("free")?.object;
    expect(object).toMatchObject({ angle: 30, text: "Pay", fill: "#ff0000" });
    expect(editing.store.get("free")).toMatchObject({ angle: 30, text: "Pay" });
  });

  test("a zone drawn is made with its name, in one write", async () => {
    const { page, editor, hand } = setUp();
    editor.take("section");
    hand.drag([1300, 50], [1700, 400]);
    await settled();
    expect(page.sent).toHaveLength(1);
    expect(page.read().nodes.get("new-1")).toMatchObject({ kind: "zone", name: "Zone", w: 400 });
  });

  test("a zone removed is one removal, and the objects drawn on it one each", async () => {
    const { page, editor, hand } = setUp();
    editor.select(["left"]);
    hand.key("Delete");
    await settled();
    expect(page.sent).toEqual([
      [
        { type: "node.remove", id: "left" },
        { type: "node.remove", id: "box" },
      ],
    ]);
    expect(page.read().screens.size).toBe(0);
  });

  test("a screen is neither removed nor made by a hand: the board is as it was", async () => {
    const { page, editing, editor, hand } = setUp();
    editor.select(["home"]);
    hand.key("Delete");
    await settled();
    expect(page.sent).toHaveLength(0);
    expect(editing.store.get("home")?.x).toBe(100);
    editor.select(["home"]);
    editor.key({ key: "d", repeat: false, shift: false, alt: false, command: true });
    await settled();
    expect(page.sent).toHaveLength(0);
    expect(editing.store.size).toBe(5);
  });
});

describe("what the page keeps of a gesture, whole", () => {
  test("a drawing dropped on a section is in it, and one taken out is on the page", async () => {
    const { page, editing, hand } = setUp();
    hand.drag([1450, 150], [2150, 150]);
    await settled();
    expect(page.sent).toEqual([
      [
        { type: "node.reparent", id: "free", parentId: "right" },
        { type: "node.move", id: "free", x: 2100, y: 100 },
      ],
    ]);
    expect(editing.store.get("free")?.parentId).toBe("right");
    hand.drag([2150, 150], [1450, 150]);
    await settled();
    expect(page.read().nodes.get("free")?.parentId).toBe(null);
  });

  test("a drawing the page has in a section goes with it, neither moved nor removed twice", async () => {
    const { page, editor, hand } = setUp({
      nodes: [{ ...shape("held", 300, 700), parentId: "left" }],
    });
    editor.select(["left"]);
    hand.key("Delete");
    await settled();
    expect(page.sent).toEqual([
      [
        { type: "node.remove", id: "left" },
        { type: "node.remove", id: "box" },
      ],
    ]);
    expect(page.read().nodes.has("held")).toBe(false);
  });

  test("a line that only crosses a section is not read as in it", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 1200, y: 0 },
    ];
    const object: BoardObject = { kind: "arrow", points, fromId: null, toId: null };
    const { editing } = setUp({
      nodes: [node("across", { kind: "object", name: "", object, x: 200, y: 500, w: 1200, h: 0 })],
    });
    expect(editing.store.get("across")?.parentId).toBe(null);
  });

  test("a group of a section, a screen and a drawing is kept, with the lock and the order", async () => {
    const { page, recording, editing, editor, results } = setUp();
    editor.select(["right", "home", "free"]);
    group(editor);
    await settled();
    const { nodes, screens } = page.read();
    const made = nodes.get("right")?.group;
    expect(made).toHaveLength(1);
    expect(screens.get("home")?.group).toEqual(made);
    expect(nodes.get("free")?.object).toMatchObject({ group: made });
    editor.select(["right"]);
    editor.step(() =>
      editor.write(editor.selected().map((one) => ({ ...one, locked: true, layer: 4 }))),
    );
    await settled();
    expect(page.sent.at(-1)?.map(({ type }) => type)).toContain("node.hold");
    expect(page.read().nodes.get("right")).toMatchObject({ locked: true, layer: 4 });
    expect(editing.store.get("right")).toMatchObject({ locked: true, layer: 4 });
    await recording.undo();
    await recording.undo();
    expect(editing.store.get("right")?.locked ?? editing.store.get("home")?.group).toBeUndefined();
    expect(results.flatMap(({ skipped }) => skipped)).toEqual([]);
  });

  test("what is drawn over a locked section stays in the hand", async () => {
    const { page, editing, editor, hand } = setUp({
      nodes: [
        node("ground", { x: 4000, w: 1000, h: 1000, locked: true }),
        node("inner", { kind: "section", parentId: "ground", depth: 1, x: 4000, w: 900, h: 900 }),
      ],
    });
    editor.setSize({ width: 8000, height: 4000 });
    editor.take("rectangle");
    hand.drag([4100, 100], [4300, 300]);
    await settled();
    expect(page.read().nodes.get("new-1")?.parentId).toBe(null);
    const drawn = editing.store.get("new-1");
    expect(drawn?.parentId).toBe(null);
    expect(drawn && editor.board.isLocked(drawn)).toBe(false);
  });

  test("a section locked keeps what is drawn on it, which the page had in no section", async () => {
    const { page, recording, editing, editor } = setUp();
    editor.select(["left"]);
    toggleLock(editor);
    await settled();
    expect(page.read().nodes.get("box")?.parentId).toBe("left");
    const box = editing.store.get("box");
    expect(box && editor.board.isLocked(box)).toBe(true);
    await recording.undo();
    expect(page.read().nodes.get("box")?.parentId).toBe(null);
    expect(page.read().nodes.get("left")?.locked).toBeUndefined();
  });

  test("an image keeps its angle, its order and its lock", async () => {
    const { page, editing, editor } = setUp({
      nodes: [
        node("photo", {
          kind: "object",
          name: "",
          object: { kind: "image", fileKey: "a.png", url: "https://files.test/a.png" },
          x: 1300,
          y: 900,
        }),
      ],
    });
    editor.step(() => {
      const photo = editing.store.get("photo");
      if (photo?.typeName === "object" && photo.kind === "image")
        editor.write([{ ...photo, angle: 45, layer: 2, locked: true }]);
    });
    await settled();
    const object = page.read().nodes.get("photo")?.object;
    expect(object).toEqual({
      kind: "image",
      fileKey: "a.png",
      url: "https://files.test/a.png",
      angle: 45,
      locked: true,
      layer: 2,
    });
  });
});

describe("a screen the hand neither removes nor makes", () => {
  const homeId = "00000000-0000-4000-8000-000000000002";
  const pointing = () => {
    const object: BoardObject = {
      kind: "arrow",
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 500 },
      ],
      fromId: homeId,
      toId: null,
    };
    const place = { x: 1300, y: 1804, w: 0, h: 500 };
    return setUp({
      nodes: [node("arrow", { kind: "object", name: "", object, ...place })],
      screens: [screen(homeId, 1200, 1500)],
      newId: () => crypto.randomUUID(),
    });
  };
  const endOf = (one: PageNode | undefined) =>
    one?.object?.kind === "arrow" ? one.object.fromId : undefined;

  test("Delete leaves it, selected, and the arrow that points from it tied", async () => {
    const { page, editor, hand } = pointing();
    editor.select([homeId]);
    hand.key("Delete");
    await settled();
    expect(page.sent).toHaveLength(0);
    expect(endOf(page.read().nodes.get("arrow"))).toBe(homeId);
    expect([...editor.selection.ids]).toEqual([homeId]);
  });

  test("an arrow copied with it points from no screen that was never made", async () => {
    const { page, editor } = pointing();
    editor.select([homeId, "arrow"]);
    editor.key({ key: "d", repeat: false, shift: false, alt: false, command: true });
    await settled();
    const copies = [...page.read().nodes.values()].filter(
      ({ id, object }) => object?.kind === "arrow" && id !== "arrow",
    );
    expect(copies).toHaveLength(1);
    expect(endOf(copies[0])).toBe(null);
  });
});

test("a key held down is one write and one undo", async () => {
  const { page, recording, editing, editor } = setUp();
  editor.select(["free"]);
  for (const repeat of [false, true, true]) {
    editing.hold(true);
    editor.key({ key: "ArrowRight", repeat, shift: false, alt: false, command: false });
    await settled();
  }
  expect(page.sent).toHaveLength(0);
  editing.hold(false);
  await settled();
  expect(page.sent).toEqual([[{ type: "node.move", id: "free", x: 1403, y: 100 }]]);
  await recording.undo();
  expect(page.read().nodes.get("free")?.x).toBe(1400);
});

describe("two people on one page", () => {
  test("another's change comes in during a drag, and both stay", async () => {
    const { page, editing, hand, theirs } = setUp();
    hand.press(1450, 150);
    hand.move(1500, 200);
    theirs({ type: "node.recolor", id: "free", color: "#00ff00" });
    theirs({ type: "node.move", id: "box", x: 700, y: 700 });
    expect(placeOf(editing.shown.nodes.get("box"))).toEqual([700, 700]);
    hand.move(1550, 250);
    hand.release(1550, 250);
    await settled();
    expect(page.sent.at(-1)).toEqual([{ type: "node.move", id: "free", x: 1500, y: 200 }]);
    expect(page.read().nodes.get("free")).toMatchObject({ x: 1500, y: 200, color: "#00ff00" });
  });

  test("what another moves out of the hand stays where they put it", async () => {
    const { page, editing, hand, theirs } = setUp();
    hand.press(1450, 150);
    hand.move(1500, 200);
    theirs({ type: "node.move", id: "free", x: 1200, y: 900 });
    hand.move(1550, 250);
    hand.release(1550, 250);
    await settled();
    expect(page.sent).toHaveLength(1);
    expect(placeOf(page.read().nodes.get("free"))).toEqual([1200, 900]);
    expect(placeOf(editing.store.get("free"))).toEqual([1200, 900]);
  });

  test("what another holds is pressed where they are seen to have it, and is back once they gave up", async () => {
    const { page, editing, editor, hand } = setUp();
    const stored = page.read();
    const free = stored.nodes.get("free") as PageNode;
    const seen = { ...stored, nodes: new Map(stored.nodes).set("free", { ...free, y: 900 }) };
    editing.meet(seen);
    hand.press(1450, 150);
    hand.release(1450, 150);
    expect([...editor.selection.ids]).toEqual([]);
    hand.press(1450, 950);
    hand.release(1450, 950);
    expect([...editor.selection.ids]).toEqual(["free"]);
    // Seen there, it was moved there by no gesture of this hand.
    await settled();
    expect(page.sent).toEqual([]);
    editing.meet(editing.shown);
    expect(placeOf(editing.store.get("free"))).toEqual([1400, 100]);
    editing.meet(seen);
    hand.drag([1450, 950], [1550, 950]);
    await settled();
    expect(page.sent).toEqual([[{ type: "node.move", id: "free", x: 1500, y: 900 }]]);
  });

  test("the others are told of what this hand moves, never of what another moves that is selected here", async () => {
    const { page, editing, editor, hand } = setUp();
    const told = () => dragOf(editor, page.read(), (id) => editing.isMine(id));
    hand.press(1450, 150);
    hand.move(1500, 200);
    expect(told()).toEqual({ ids: ["free"], dx: 50, dy: 50 });
    editor.cancel();
    await settled();
    const stored = page.read();
    const free = stored.nodes.get("free") as PageNode;
    editor.take("hand");
    editor.select(["free"]);
    editing.meet({ ...stored, nodes: new Map(stored.nodes).set("free", { ...free, y: 900 }) });
    hand.press(3500, 3500);
    hand.move(3600, 3600);
    expect(editor.busy).toBe(true);
    expect(told()).toBe(null);
  });

  test("a drawing whose section another moved away is not put back in it", async () => {
    const { page, editing, editor, theirs } = setUp();
    theirs({ type: "node.move", id: "left", x: 0, y: 5000 });
    expect(editing.store.get("box")?.parentId).toBe(null);
    editor.select(["box"]);
    editor.step(() => editor.write(editor.selected().map((item) => ({ ...item, w: 200 }))));
    await settled();
    expect(page.sent.at(-1)).toEqual([
      { type: "node.resize", id: "box", x: 600, y: 100, w: 200, h: 100 },
    ]);
  });

  test("what another removes leaves the hand", async () => {
    const { page, editing, hand, theirs } = setUp();
    hand.press(1450, 150);
    hand.move(1500, 200);
    theirs({ type: "node.remove", id: "free" });
    hand.move(1550, 250);
    hand.release(1550, 250);
    await settled();
    expect(page.sent).toHaveLength(1);
    expect(editing.store.get("free") === undefined).toBe(true);
  });

  test("what the page refuses is told, and goes back to where it was", async () => {
    const { page, editing, editor, results } = setUp();
    // As the server would: another's change made it impossible, which the editor does not know.
    page.apply([
      { type: "node.create", node: { ...node("s1", { kind: "section", parentId: "right" }) } },
    ]);
    editor.step(() => {
      const right = editing.store.get("right");
      if (right) editor.write([{ ...right, parentId: "nowhere" }]);
    });
    await settled();
    expect(results.at(-1)?.skipped.map(({ reason }) => reason)).toEqual([
      "NODE_PARENT_ON_OTHER_PAGE",
    ]);
    expect(editing.store.get("right")?.parentId ?? null).toBe(null);
  });

  test("an undo takes back this person's gesture alone", async () => {
    const { page, recording, editing, hand, theirs } = setUp();
    hand.drag([1450, 150], [1550, 250]);
    await settled();
    theirs({ type: "node.move", id: "box", x: 700, y: 700 });
    await recording.undo();
    expect(placeOf(page.read().nodes.get("free"))).toEqual([1400, 100]);
    expect(placeOf(editing.store.get("free"))).toEqual([1400, 100]);
    expect(placeOf(editing.store.get("box"))).toEqual([700, 700]);
    await recording.redo();
    expect(placeOf(editing.store.get("free"))).toEqual([1500, 200]);
  });

  test("an arrow follows what it is tied to, in the same batch, and one undo brings both back", async () => {
    const { page, recording, editing, editor, theirs } = setUp();
    const tiedId = "00000000-0000-4000-8000-000000000001";
    const arrow: BoardObject = {
      kind: "arrow",
      points: [
        { x: 0, y: 0 },
        { x: 300, y: 0 },
      ],
      fromId: tiedId,
      toId: null,
    };
    const { depth: _box, ...box } = shape(tiedId, 0, 2000);
    const { depth: _tie, ...tie } = shape("tie", 100, 2050);
    theirs(
      { type: "node.create", node: box },
      { type: "node.create", node: { ...tie, w: 300, h: 0, object: arrow } },
    );
    const sent = page.sent.length;
    editor.select([tiedId]);
    editor.step(() => editor.write(editor.selected().map((item) => ({ ...item, y: 2400 }))));
    editing.write();
    expect(page.sent.length).toBe(sent + 1);
    const moved = page.sent.at(-1)?.flatMap((change) => ("id" in change ? change.id : []));
    expect(new Set(moved)).toEqual(new Set([tiedId, "tie"]));
    expect(page.read().nodes.get("tie")?.y).not.toBe(2050);
    await recording.undo();
    expect(page.read().nodes.get(tiedId)?.y).toBe(2000);
    expect(page.read().nodes.get("tie")?.y).toBe(2050);
  });
});
