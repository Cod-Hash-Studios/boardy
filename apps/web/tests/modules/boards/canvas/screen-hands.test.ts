import { afterEach, describe, expect, test } from "bun:test";
import { openEditor } from "@app/canvas/board-editor";
import type { BoardItem } from "@app/canvas/model/board-item";
import { RecordStore } from "@app/canvas/model/record-store";
import type { ScreenMessage } from "@app/types/modules/screens/channel";
import type { EditScreenInput } from "@app/types/modules/screens/inputs";
import { waitFor } from "@testing-library/react";
import { listen } from "../../../../src/modules/boards/canvas/hands";
import { LiveScreens } from "../../../../src/modules/boards/canvas/live-screens";
import { ScreenHands } from "../../../../src/modules/boards/canvas/screen-hands";
import { isCommandK, isMac } from "../../../../src/modules/boards/engine/keys";
import type { ScreenPlace } from "../../../../src/modules/boards/engine/page-store";
import { portsRead, readyPage } from "../../../helpers/page-port";

const SHA = "a".repeat(64);
const NO_KEYS = { shift: false, ctrl: false, meta: false, alt: false };
const closing: (() => void)[] = [];

afterEach(() => {
  for (const close of closing.splice(0).reverse()) close();
  Reflect.deleteProperty(document, "elementFromPoint");
  Reflect.deleteProperty(navigator, "userActivation");
  document.body.replaceChildren();
});

/** What the browser says of the person's own presses, which no page can forge. */
const acting = (isActive: boolean) =>
  Object.defineProperty(navigator, "userActivation", { value: { isActive }, configurable: true });

/** A board of one live screen, 390 × 844 at its origin, its page ready, and what is laid over it. */
async function setUp({ mayWrite = true, over = [] as BoardItem[] } = {}) {
  const host = document.createElement("div");
  host.tabIndex = 0;
  document.body.append(host);
  const place: ScreenPlace = {
    id: "home",
    parentId: null,
    name: "Home",
    x: 0,
    y: 0,
    w: 390,
    h: 844,
    url: "about:blank",
    previewUrl: null,
    version: "1",
    previewVersion: null,
    byAgent: false,
  };
  const store = new RecordStore<BoardItem>();
  const { id, name, x, y, w, h } = place;
  const screen: BoardItem = { typeName: "screen", id, name, parentId: null, x, y, w, h };
  store.transact(() => store.put([screen, ...over]), "remote");
  const opened = openEditor({
    store,
    newId: () => "new",
    names: { zone: "Zone", section: "Section" },
  });
  const { editor } = opened;
  editor.setSize({ width: 1440, height: 900 });
  if (!mayWrite) editor.take("hand");
  const useScreen = { stop: "Stop", back: "Back", escape: "Esc", editable: mayWrite };
  const screens = new LiveScreens(host, { useScreen }, { onOpen: () => {}, onMark: () => {} });
  const menus: string[] = [];
  const stop = listen(host, {
    editor,
    undo: () => {},
    redo: () => {},
    nameAt: () => null,
    mayWrite: () => mayWrite,
    fit: () => {},
    onMenu: () => menus.push([...editor.selection.ids].join()),
    onHeld: () => {},
    onTaken: () => {},
    onPoint: () => {},
    onInput: () => {},
  });
  const written: EditScreenInput[] = [];
  let isAwaited = false;
  const hands = new ScreenHands(host, {
    editor,
    screens,
    mayWrite: () => mayWrite,
    isAwaited: () => isAwaited,
    onScreenEdits: (_, input) => written.push(input),
  });
  closing.push(
    opened.close,
    () => screens.close(),
    stop,
    () => hands.close(),
  );
  screens.update(new Map([[place.id, place]]));
  screens.follow(editor.camera, { width: 1440, height: 900, dpr: 1 });
  await waitFor(() => expect(host.querySelectorAll("iframe").length).toBe(1));
  const frame = host.querySelector("iframe") as HTMLIFrameElement;
  const port = readyPage(frame);
  closing.push(() => port.close());
  Object.defineProperty(document, "elementFromPoint", { value: () => frame, configurable: true });
  acting(true);
  const says = async (message: ScreenMessage) => {
    port.postMessage(message);
    await portsRead();
  };
  const { layer } = screens;
  return {
    host,
    editor,
    layer,
    hands,
    menus,
    written,
    says,
    gesture: (type: "press" | "move" | "release" | "menu", at: number) =>
      says({ v: 1, type, x: at, y: at, ...NO_KEYS }),
    move: (clientX: number, clientY: number, target: Element = host) =>
      target.dispatchEvent(
        new PointerEvent("pointermove", { isPrimary: true, clientX, clientY, bubbles: true }),
      ),
    await: () => {
      isAwaited = true;
      hands.takeBack();
    },
    outlines: () => [...host.querySelectorAll<SVGElement>("svg[data-board-layer] > *")],
  };
}

const BOX = { parentId: null, color: null, x: 100, y: 100, w: 100, h: 100 } as const;
const note: BoardItem = { ...BOX, typeName: "object", kind: "note", id: "note", text: "Hello" };
const frameOver: BoardItem = {
  ...BOX,
  typeName: "object",
  kind: "shape",
  id: "around",
  shape: "rectangle",
};

describe("the pointer over a live page", () => {
  test("a page under the pointer takes it, but not under a tool that draws, nor a click awaited", async () => {
    const { editor, layer, move, hands, await: awaits } = await setUp();
    move(20, 20);
    expect(layer.glanced).toBe("home");
    expect(editor.interaction.hovered === null).toBe(true);
    move(800, 20);
    expect(layer.glanced).toBeNull();
    editor.take("pencil");
    move(20, 20);
    expect(layer.glanced).toBeNull();
    editor.take("select");
    move(20, 20);
    expect(layer.glanced).toBe("home");
    awaits();
    move(20, 20);
    expect(layer.glanced).toBeNull();
    hands.close();
  });

  test("a note over the page keeps its press, whole; a shape with no fill, on its line alone", async () => {
    const { layer, move, outlines } = await setUp({ over: [note] });
    move(150, 150);
    expect(layer.glanced).toBeNull();
    move(20, 20);
    expect(layer.glanced).toBe("home");
    const [laid] = outlines();
    expect(outlines().length).toBe(1);
    expect(laid?.style.pointerEvents).toBe("fill");
    // The pointer comes to the note from the page: heard there, the board has it back.
    if (laid) move(150, 150, laid);
    expect(layer.glanced).toBeNull();
    expect(outlines().length).toBe(0);
  });

  test("inside a shape with no fill, the page has the pointer", async () => {
    const { layer, move, outlines } = await setUp({ over: [frameOver] });
    move(100, 150);
    expect(layer.glanced).toBeNull();
    move(150, 150);
    expect(layer.glanced).toBe("home");
    expect(outlines().map((one) => one.style.pointerEvents)).toEqual(["stroke"]);
  });

  test("over the handles of the screen selected, the board keeps it", async () => {
    const { editor, layer, move, outlines } = await setUp();
    editor.select(["home"]);
    move(2, 400);
    expect(layer.glanced).toBeNull();
    move(50, 400);
    expect(layer.glanced).toBe("home");
    expect(outlines().map(({ tagName }) => tagName)).toEqual(["rect"]);
  });

  test("a press dragged in the page moves its screen, and the page's menu is the board's", async () => {
    const { editor, layer, menus, move, gesture } = await setUp();
    move(20, 20);
    await gesture("press", 20);
    await gesture("move", 60);
    await gesture("move", 80);
    await gesture("release", 80);
    expect(editor.store.get("home")?.x).toBe(60);
    // What a page says once let go moves nothing.
    await gesture("move", 200);
    expect(editor.store.get("home")?.x).toBe(60);
    editor.select([]);
    await gesture("menu", 100);
    expect(menus).toEqual(["home"]);
    expect(layer.glanced).toBe("home");
  });

  test("a page never given the pointer moves nothing, nor one whose press no person made", async () => {
    const { editor, move, gesture } = await setUp();
    await gesture("press", 20);
    await gesture("move", 80);
    await gesture("release", 80);
    expect(editor.store.get("home")?.x).toBe(0);
    acting(false);
    move(20, 20);
    await gesture("press", 20);
    await gesture("move", 80);
    await gesture("release", 80);
    expect(editor.store.get("home")?.x).toBe(0);
  });

  test("a press the page made up leaves the screen where it is as the pointer moves on", async () => {
    const { editor, move, gesture } = await setUp();
    acting(false);
    move(20, 20);
    await gesture("press", 20);
    move(900, 700);
    expect(editor.busy).toBe(false);
    expect(editor.store.get("home")?.x).toBe(0);
  });

  test("a press waiting for its person goes nowhere once the board moved, or its tool did", async () => {
    const { host, editor, layer, move, says, gesture, hands } = await setUp({
      over: [{ ...note, x: 700 }],
    });
    const waits = async () => {
      acting(false);
      move(20, 20);
      await gesture("press", 20);
    };
    await waits();
    // The pointer off the page, the page has it no more.
    move(1000, 20);
    expect(layer.glanced).toBeNull();
    await waits();
    // Another object now stands where the page said it was pressed.
    await says({ v: 1, type: "wheel", x: 20, y: 20, dx: 680, dy: 0, mode: 0, ...NO_KEYS });
    Object.defineProperty(document, "elementFromPoint", { value: () => host, configurable: true });
    acting(true);
    await gesture("move", 120);
    await gesture("release", 120);
    expect(editor.store.get("note")?.x).toBe(700);
    editor.look({ x: 0, y: 0, zoom: 1 });
    await waits();
    // The key that takes the pencil is a person's, and no press.
    editor.take("pencil");
    hands.takeBack();
    acting(true);
    await gesture("move", 60);
    await gesture("release", 90);
    expect([editor.busy, [...editor.store.values()].length]).toEqual([false, 2]);
  });

  test("a press that went nowhere takes its move and its release along", async () => {
    for (const next of ["move", "release"] as const) {
      const { host, move, gesture, hands } = await setUp();
      acting(false);
      move(20, 20);
      await gesture("press", 20);
      hands.takeBack();
      const heard: string[] = [];
      for (const type of ["pointerdown", "pointermove", "pointerup"])
        host.addEventListener(type, () => heard.push(type));
      acting(true);
      await gesture(next, 600);
      await gesture("release", 700);
      expect(heard).toEqual([]);
    }
  });

  test("a page saying its words are typed presses nothing once the pointer is elsewhere", async () => {
    for (const tool of ["pencil", "eraser", "select"]) {
      for (const isStillTyped of [true, false]) {
        const { editor, move, says, gesture, hands } = await setUp({ over: [{ ...note, x: 700 }] });
        move(20, 20);
        await says({ v: 1, type: "editing", on: true });
        if (tool !== "select") {
          editor.take(tool);
          hands.takeBack();
        }
        move(1000, 20);
        if (!isStillTyped) await says({ v: 1, type: "editing", on: false });
        await gesture("press", 20);
        for (const at of [60, 750, 800]) await gesture("move", at);
        await gesture("release", 800);
        const where = ["home", "note", "new"].map((id) => editor.store.get(id)?.x);
        expect(where).toEqual([0, 700, undefined]);
      }
    }
  });

  test("a page whose words are typed is dragged by a press on it, the pointer come back", async () => {
    const { editor, move, says, gesture } = await setUp();
    move(20, 20);
    await says({ v: 1, type: "editing", on: true });
    move(1000, 20);
    move(20, 20);
    await says({ v: 1, type: "editing", on: false });
    await gesture("press", 20);
    await gesture("move", 60);
    await gesture("release", 60);
    expect(editor.store.get("home")?.x).toBe(40);
  });

  test("a page that presses again without letting go leaves nothing held", async () => {
    const { editor, move, gesture } = await setUp();
    move(20, 20);
    await gesture("press", 20);
    acting(false);
    await gesture("press", 20);
    await gesture("release", 20);
    expect(editor.busy).toBe(false);
  });

  test("a real press on the board ends the one a page still holds, which moves nothing after", async () => {
    const { host, editor, move, gesture } = await setUp({ over: [{ ...note, x: 700 }] });
    move(20, 20);
    await gesture("press", 20);
    await gesture("move", 60);
    const real = (type: string, clientX: number) => {
      const init = { isPrimary: true, clientX, clientY: 150, bubbles: true };
      const event = new PointerEvent(type, init);
      Object.defineProperty(event, "isTrusted", { value: true });
      host.dispatchEvent(event);
    };
    host.setPointerCapture = () => {};
    real("pointerdown", 750);
    expect(editor.store.get("home")?.x).toBe(0);
    real("pointermove", 800);
    await gesture("move", 300);
    await gesture("release", 300);
    expect(editor.busy).toBe(true);
    expect(editor.store.get("home")?.x).toBe(0);
    expect(editor.store.get("note")?.x).toBe(750);
  });
});

describe("a screen used in place", () => {
  test("a second press in the page uses it, and Escape, there or here, gives the board back", async () => {
    const { host, layer, move, gesture, says } = await setUp({ mayWrite: false });
    const twice = async () => {
      move(20, 20);
      for (const type of ["press", "release", "press"] as const) await gesture(type, 20);
    };
    await twice();
    expect(layer.used).toBe("home");
    expect(host.querySelector<HTMLElement>("[data-screen-bar]")?.style.display).toBe("flex");
    // Used, it keeps the pointer whole.
    move(20, 20);
    expect(layer.glanced).toBeNull();
    await says({ v: 1, type: "escape" });
    expect(layer.used).toBeNull();
    await twice();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(layer.used).toBeNull();
  });

  test("a double press where the page has no pointer yet uses it too, and a press beside ends it", async () => {
    const { host, layer } = await setUp({ mayWrite: false });
    const at = { clientX: 30, clientY: 30, bubbles: true };
    host.dispatchEvent(new MouseEvent("dblclick", at));
    expect(layer.used).toBe("home");
    host.dispatchEvent(new PointerEvent("pointerdown", { ...at, clientX: 900, isPrimary: true }));
    expect(layer.used).toBeNull();
  });

  test("who may change the board edits it instead", async () => {
    const { host, layer } = await setUp();
    host.dispatchEvent(new MouseEvent("dblclick", { clientX: 30, clientY: 30, bubbles: true }));
    expect(layer.used).toBeNull();
  });
});

describe("a screen's elements edited in its page", () => {
  const edits: ScreenMessage = {
    v: 1,
    type: "edits",
    sha256: SHA,
    edits: [{ kind: "remove", at: 1 }],
  };

  test("an element picked lets go of the board's selection, and its change is handed on", async () => {
    const { editor, move, says, written } = await setUp();
    move(20, 20);
    editor.select(["home"]);
    await says({ v: 1, type: "picked" });
    expect(editor.selection.ids.size).toBe(0);
    await says(edits);
    expect(written.map(({ sha256 }) => sha256)).toEqual([SHA]);
    await says({ v: 1, type: "screen" });
    expect([...editor.selection.ids]).toEqual(["home"]);
  });

  test("the palette asked for in a page is the board's to open, a reader's too, if that page has the keyboard and a person pressed", async () => {
    const { host, layer, move, says } = await setUp({ mayWrite: false });
    const heard: string[] = [];
    host.addEventListener("keydown", (event) => {
      if (isCommandK(event, isMac())) heard.push(event.key);
    });
    move(20, 20);
    await says({ v: 1, type: "palette" });
    expect(heard).toEqual([]);
    host.querySelector("iframe")?.focus();
    acting(false);
    await says({ v: 1, type: "palette" });
    expect(heard).toEqual([]);
    // The pointer gone elsewhere leaves the keyboard where it was.
    acting(true);
    move(800, 20);
    expect(layer.glanced).toBeNull();
    host.querySelector("iframe")?.focus();
    await says({ v: 1, type: "palette" });
    expect(heard).toEqual(["k"]);
  });

  test("nothing is written for a page out of edit, a press nobody made, or who may only read", async () => {
    const one = await setUp();
    await one.says(edits);
    acting(false);
    one.move(20, 20);
    await one.says(edits);
    expect(one.written.length).toBe(0);
    const reader = await setUp({ mayWrite: false });
    reader.move(20, 20);
    await reader.says(edits);
    reader.hands.pickElements("home", SHA, [1]);
    expect(reader.written.length).toBe(0);
  });
});
