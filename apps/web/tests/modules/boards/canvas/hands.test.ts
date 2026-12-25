import { afterEach, describe, expect, test } from "bun:test";
import { openEditor } from "@app/canvas/board-editor";
import type { BoardItem } from "@app/canvas/model/board-item";
import { RecordStore } from "@app/canvas/model/record-store";
import type { Editor } from "@app/canvas/tools/editor";
import { cssOf, listen, listenClicks } from "../../../../src/modules/boards/canvas/hands";

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

function setUp({ mayWrite = true } = {}) {
  const host = document.createElement("div");
  host.tabIndex = 0;
  document.body.append(host);
  const store = new RecordStore<BoardItem>();
  const screen = { typeName: "screen", name: "Home", parentId: null, x: 100, y: 100 } as const;
  store.transact(() => store.put([{ ...screen, id: "home", w: 200, h: 300 }]), "remote");
  const opened = openEditor({
    store,
    newId: () => crypto.randomUUID(),
    names: { zone: "Zone", section: "Section" },
  });
  opened.editor.setSize({ width: 1000, height: 800 });
  const told: string[] = [];
  const stop = listen(host, {
    editor: opened.editor,
    nameAt: ({ y }) => (y < 100 ? "home" : null),
    undo: () => told.push("undo"),
    redo: () => told.push("redo"),
    mayWrite: () => mayWrite,
    fit: (what) => told.push(`fit ${what}`),
    onMenu: () => told.push(`menu ${[...opened.editor.selection.ids].join()}`),
    onHeld: (held) => told.push(held ? "held" : "let go"),
    onTaken: () => {},
    onPoint: () => {},
    onInput: () => {},
  });
  closing.push(() => {
    stop();
    opened.close();
    host.remove();
  });
  const key = (name: string, more: KeyboardEventInit = {}, target: EventTarget = document.body) =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more }),
    );
  return { host, editor: opened.editor, told, key };
}

/** Fingers on a touch screen, the first of them the primary one. */
const touching =
  (host: HTMLElement) =>
  (type: string, pointerId: number, x: number, y = 150) =>
    host.dispatchEvent(
      new PointerEvent(type, {
        pointerId,
        pointerType: "touch",
        isPrimary: pointerId === 1,
        clientX: x,
        clientY: y,
      }),
    );

/** A stylus, `how` it is told: its pressure, a hover's buttons. */
const writing =
  (host: HTMLElement) =>
  (type: string, x: number, y = 600, how: PointerEventInit = {}) =>
    host.dispatchEvent(
      new PointerEvent(type, {
        ...{ pointerId: 9, pointerType: "pen", isPrimary: true, clientX: x, clientY: y },
        ...how,
      }),
    );
/** The lines drawn, each as the ways across of its points. */
const linesOf = (editor: Editor) =>
  [...editor.store.values()].flatMap((item) =>
    item.typeName === "object" && item.kind === "draw"
      ? [item.points.map(({ x }) => Math.round(item.x + x))]
      : [],
  );

describe("the browser's pointer and keys, as the editor hears them", () => {
  test("the space bar held as the window loses the focus is let go", () => {
    const { editor, key } = setUp();
    key(" ");
    expect(editor.cursor.kind).toBe("hand");
    window.dispatchEvent(new Event("blur"));
    expect(editor.cursor.kind).toBe("default");
  });

  test("a name is its screen's: a press takes it and drags it", () => {
    const { host, editor } = setUp();
    const at = (type: string, x: number, y: number) =>
      host.dispatchEvent(
        new PointerEvent(type, { isPrimary: true, clientX: x, clientY: y, bubbles: true }),
      );
    at("pointerdown", 150, 90);
    at("pointermove", 250, 90);
    at("pointerup", 250, 90);
    expect([...editor.selection.ids]).toEqual(["home"]);
    expect(editor.store.get("home")?.x).toBe(200);
  });

  test("a drag cut by another window is taken back", () => {
    const { host, editor } = setUp();
    const at = (type: string, x: number, y: number) =>
      host.dispatchEvent(
        new PointerEvent(type, { isPrimary: true, clientX: x, clientY: y, bubbles: true }),
      );
    at("pointerdown", 150, 150);
    at("pointermove", 250, 150);
    expect(editor.store.get("home")?.x).toBe(200);
    window.dispatchEvent(new Event("blur"));
    expect(editor.busy).toBe(false);
    expect(editor.store.get("home")?.x).toBe(100);
  });

  test("Space and Enter press a button laid on the board, and are the board's elsewhere", () => {
    const { host, editor, key } = setUp();
    const button = document.createElement("button");
    host.append(button);
    // Left to the browser, which presses the button.
    expect([key(" ", {}, button), key("Enter", {}, button)]).toEqual([true, true]);
    expect(editor.cursor.kind).toBe("default");
    expect(key(" ", {}, host)).toBe(false);
  });

  test("an undo is the page's history's, never the editor's own", () => {
    const { editor, told, key } = setUp();
    editor.select(["home"]);
    key("ArrowRight");
    key("z", { ctrlKey: true, code: "KeyZ" });
    key("y", { ctrlKey: true, code: "KeyY" });
    expect(told).toEqual(["held", "undo", "redo"]);
    expect(editor.store.get("home")?.x).toBe(101);
  });

  test("two fingers move and zoom the view, what the first one began given up, until both are lifted", () => {
    const { host, editor } = setUp();
    const at = touching(host);
    at("pointerdown", 1, 150);
    at("pointermove", 1, 250);
    expect(editor.store.get("home")?.x).toBe(200);
    at("pointerdown", 2, 450);
    expect([editor.busy, editor.store.get("home")?.x]).toEqual([false, 100]);
    // Twice as far apart, about their middle: what was there is still.
    at("pointermove", 1, 150);
    at("pointermove", 2, 550);
    expect(editor.camera.zoom).toBeCloseTo(2, 6);
    expect(editor.camera.x + 350 / 2).toBeCloseTo(350, 6);
    // Together, they only move it.
    const { x, y } = editor.camera;
    at("pointermove", 1, 150, 190);
    at("pointermove", 2, 550, 190);
    expect(editor.camera.zoom).toBeCloseTo(2, 6);
    expect([editor.camera.x - x, editor.camera.y - y]).toEqual([
      expect.closeTo(0, 6),
      expect.closeTo(-20, 6),
    ]);
    // The one left does nothing until it is lifted too.
    at("pointerup", 2, 550, 190);
    at("pointermove", 1, 400, 400);
    at("pointerup", 1, 400, 400);
    expect([editor.store.get("home")?.x, editor.selection.ids.size]).toEqual([100, 0]);
    // A finger alone has the board again: the screen, now at 2 to 1.
    const [left, top] = [(150 - editor.camera.x) * 2, (150 - editor.camera.y) * 2];
    at("pointerdown", 1, left, top);
    at("pointermove", 1, left + 100, top);
    at("pointerup", 1, left + 100, top);
    expect(editor.store.get("home")?.x).toBe(150);
  });

  test("a palm laid beside the pen takes nothing from what it draws", () => {
    const { host, editor } = setUp();
    const [touch, pen] = [touching(host), writing(host)];
    pen("pointerdown", 150, 150);
    pen("pointermove", 250, 150);
    touch("pointerdown", 1, 700, 700);
    touch("pointerdown", 2, 740, 720);
    touch("pointermove", 1, 710, 700);
    pen("pointermove", 350, 150);
    touch("pointerup", 1, 710, 700);
    pen("pointerup", 350, 150);
    expect(editor.store.get("home")?.x).toBe(300);
  });

  test("a pen takes over from the palm laid before it, whatever the palm began", () => {
    const { host, editor } = setUp();
    const [touch, pen] = [touching(host), writing(host)];
    editor.take("pencil");
    touch("pointerdown", 1, 700, 700);
    touch("pointermove", 1, 720, 700);
    pen("pointerdown", 400);
    touch("pointermove", 1, 740, 700);
    pen("pointermove", 500);
    touch("pointercancel", 1, 740, 700);
    pen("pointerup", 500);
    const [line, ...others] = linesOf(editor);
    expect([line?.[0], line?.at(-1), others]).toEqual([400, 500, []]);
    // Laid in two places, it looked: the view stays where it was once the pen is there.
    const before = editor.camera;
    touch("pointerdown", 1, 700, 700);
    touch("pointerdown", 2, 740, 720);
    pen("pointerdown", 400, 500);
    touch("pointermove", 1, 640, 700);
    pen("pointerup", 400, 500);
    touch("pointermove", 1, 600, 700);
    expect(editor.camera).toEqual(before);
  });

  test("the pencil a pen drew with hears no finger alone, and two still move the view", () => {
    const { host, editor } = setUp();
    const [touch, pen] = [touching(host), writing(host)];
    const finger = (x: number) => {
      touch("pointerdown", 1, x, 600);
      touch("pointermove", 1, x + 50, 600);
      touch("pointerup", 1, x + 50, 600);
    };
    editor.take("pencil");
    // No pen yet: a finger draws.
    finger(400);
    expect(linesOf(editor)).toHaveLength(1);
    pen("pointerdown", 400, 500);
    pen("pointermove", 500, 500);
    pen("pointerup", 500, 500);
    finger(600);
    expect(linesOf(editor)).toHaveLength(2);
    touch("pointerdown", 1, 400, 600);
    touch("pointerdown", 2, 600, 600);
    touch("pointermove", 1, 400, 650);
    touch("pointermove", 2, 600, 650);
    touch("pointerup", 2, 600, 650);
    touch("pointerup", 1, 400, 650);
    expect(editor.camera.y).toBeCloseTo(-50, 6);
    // Taken in hand again, it is a finger's as well.
    editor.take("select");
    finger(700);
    editor.take("pencil");
    finger(700);
    expect(linesOf(editor)).toHaveLength(3);
  });

  test("what is wider than a thumb is a palm: it takes nothing in hand, and is not one of two", () => {
    const { host, editor } = setUp();
    const touch = touching(host);
    const palm = { pointerType: "touch", pointerId: 1, isPrimary: true, width: 60, height: 160 };
    const at = (type: string, x: number, y: number) =>
      host.dispatchEvent(new PointerEvent(type, { ...palm, clientX: x, clientY: y }));
    at("pointerdown", 150, 150);
    at("pointermove", 250, 150);
    expect([editor.busy, editor.store.get("home")?.x]).toEqual([false, 100]);
    touch("pointerdown", 2, 400, 600);
    touch("pointermove", 2, 400, 700);
    expect(editor.camera).toEqual({ x: 0, y: 0, zoom: 1 });
    // One laid by its edge is known for a palm as it widens: what it began is taken back.
    const edge = { ...palm, clientY: 150 };
    host.dispatchEvent(new PointerEvent("pointerdown", { ...edge, height: 40, clientX: 150 }));
    host.dispatchEvent(new PointerEvent("pointermove", { ...edge, height: 50, clientX: 250 }));
    expect(editor.store.get("home")?.x).toBe(200);
    host.dispatchEvent(new PointerEvent("pointermove", { ...edge, clientX: 260 }));
    host.dispatchEvent(new PointerEvent("pointerup", { ...edge, clientX: 260 }));
    expect([editor.busy, editor.store.get("home")?.x]).toEqual([false, 100]);
  });

  test("a line is as wide as the pen pressed: told by a pen alone, and its last once lifted", () => {
    const { host, editor } = setUp();
    const pen = writing(host);
    editor.take("pencil");
    pen("pointerdown", 400, 600, { pressure: 0.2 });
    for (let x = 410; x <= 600; x += 10) pen("pointermove", x, 600, { pressure: 0.8 });
    pen("pointerup", 600, 600, { pressure: 0 });
    pen("pointerdown", 400, 500, { pressure: 0.4 });
    pen("pointerup", 400, 500, { pressure: 0 });
    const mouse = { pointerId: 1, pointerType: "mouse", isPrimary: true, pressure: 0.5 };
    const at = (type: string, x: number, more = {}) =>
      host.dispatchEvent(new PointerEvent(type, { ...mouse, clientX: x, clientY: 700, ...more }));
    at("pointerdown", 400);
    at("pointermove", 500);
    const [line, dot, even] = [...editor.store.values()].flatMap((item) =>
      item.typeName === "object" && item.kind === "draw" ? [item.pressures] : [],
    );
    expect([line?.[0], line?.at(-1)]).toEqual([0.2, 0.8]);
    expect(dot).toEqual([0.4, 0.4]);
    // A mouse says a half all along: its speed tells the line.
    expect(even).not.toContain(0.5);
  });

  test("two fingers whose end was never told leave the board to the next one", () => {
    const { host, editor } = setUp();
    const touch = touching(host);
    touch("pointerdown", 1, 700);
    touch("pointerdown", 2, 740);
    window.dispatchEvent(new Event("blur"));
    const mouse = { isPrimary: true, pointerType: "mouse", clientX: 150, clientY: 150 };
    host.dispatchEvent(new PointerEvent("pointerdown", mouse));
    host.dispatchEvent(new PointerEvent("pointerup", mouse));
    expect([...editor.selection.ids]).toEqual(["home"]);
  });

  test("a click is one press let go in place, never one of two fingers", () => {
    const { host } = setUp();
    const clicks: number[] = [];
    const abort = new AbortController();
    closing.push(() => abort.abort());
    listenClicks(host, abort.signal, ({ clientX }) => clicks.push(clientX));
    const at = touching(host);
    at("pointerdown", 1, 300);
    at("pointerup", 1, 302);
    at("pointerdown", 1, 400);
    at("pointermove", 1, 480);
    at("pointerup", 1, 480);
    at("pointerdown", 1, 500);
    at("pointerdown", 2, 600);
    at("pointerup", 2, 600);
    at("pointerup", 1, 500);
    expect(clicks).toEqual([302]);
  });

  test("a key is held until any is let go, or the window left: ⌘ up may be all that is told", () => {
    const { host, editor, told, key } = setUp();
    editor.select(["home"]);
    key("ArrowRight");
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Meta" }));
    key("ArrowRight");
    window.dispatchEvent(new Event("blur"));
    key("ArrowRight");
    host.dispatchEvent(new PointerEvent("pointerdown", { isPrimary: true, button: 2 }));
    expect(told).toEqual(["held", "let go", "held", "let go", "held", "let go"]);
  });

  test("Tab goes through the board once it has the focus, never from the page around it", () => {
    const { host, editor, key } = setUp();
    expect(key("Tab")).toBe(true);
    expect(editor.selection.ids.size).toBe(0);
    expect(key("Tab", {}, host)).toBe(false);
    expect([...editor.selection.ids]).toEqual(["home"]);
  });

  test("who may only look has the keys that look, never the page's history", () => {
    const { editor, told, key } = setUp({ mayWrite: false });
    key("=", { ctrlKey: true });
    expect(editor.camera.zoom).toBe(1.25);
    key("!", { shiftKey: true, code: "Digit1" });
    key("z", { ctrlKey: true, code: "KeyZ" });
    expect(told).toEqual(["fit page"]);
  });

  test("a notch turned with Ctrl is a mouse's quarter step, less is two fingers that spread", () => {
    const { host, editor } = setUp();
    const wheel = (deltaY: number, deltaMode: number = WheelEvent.DOM_DELTA_PIXEL) =>
      // Happy-dom's wheel has neither a pointer nor keys.
      host.dispatchEvent(
        Object.assign(new WheelEvent("wheel", { deltaY, deltaMode }), {
          ctrlKey: true,
          clientX: 10,
          clientY: 10,
        }),
      );
    /** Where a notch leads, in the frames it takes. */
    const settled = () => {
      for (let time = 0; editor.tick(time); time += 16);
      return editor.camera.zoom;
    };
    wheel(-100);
    expect(editor.camera.zoom).toBeLessThan(Math.exp(0.25));
    expect(settled()).toBeCloseTo(Math.exp(0.25), 6);
    wheel(45);
    expect(editor.camera.zoom).toBeCloseTo(Math.exp(0.25) / 2, 6);
    // Counted in lines, it is always a mouse's.
    wheel(3, WheelEvent.DOM_DELTA_LINE);
    expect(settled()).toBeCloseTo(0.5, 6);
    // A display enlarged to 150 % tells a notch by less, and it is one still.
    wheel(-66.7);
    expect(settled()).toBeCloseTo(0.5 * Math.exp(0.25), 6);
  });

  test("with the Ctrl key down, the smallest turn is a wheel's; without, two fingers' that spread", () => {
    const { host, editor } = setUp();
    const wheel = (deltaY: number) =>
      host.dispatchEvent(
        Object.assign(new WheelEvent("wheel", { deltaY }), {
          ctrlKey: true,
          clientX: 10,
          clientY: 10,
        }),
      );
    const held = (type: string, ctrlKey: boolean) =>
      window.dispatchEvent(new KeyboardEvent(type, { key: "Control", ctrlKey }));
    const settled = () => {
      for (let time = 0; editor.tick(time); time += 16);
      return editor.camera.zoom;
    };
    held("keydown", true);
    wheel(-9);
    expect(settled()).toBeCloseTo(Math.exp(9 / 180), 6);
    held("keyup", false);
    wheel(-9);
    expect(editor.camera.zoom).toBeCloseTo(Math.exp(9 / 180) * 2 ** (9 / 45), 6);
  });

  test("a pinch as Safari tells it zooms by what the wheel of another browser would, on the board alone", () => {
    const { host, editor } = setUp();
    const gesture = (type: string, scale: number, clientX = 40, target: EventTarget = host) =>
      target.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true }), { scale, clientX, clientY: 60 }),
      );
    // What Chrome says of fingers twice as far apart: `100 * log(scale)`.
    const twice = 2 ** ((100 * Math.LN2) / 45);
    gesture("gesturestart", 1);
    gesture("gesturechange", 1.5);
    gesture("gesturechange", 2);
    expect(editor.camera.zoom).toBeCloseTo(twice, 6);
    // What is under the pointer stays there.
    expect(40 / editor.camera.zoom + editor.camera.x).toBeCloseTo(40, 6);
    // The next one counts from its own start, on a panel laid over the board as well.
    gesture("gesturestart", 1, 40, document.body);
    gesture("gesturechange", 0.5, 40, document.body);
    expect(editor.camera.zoom).toBeCloseTo(1, 6);
    gesture("gesturestart", 1, 4000, document.body);
    gesture("gesturechange", 3, 4000, document.body);
    expect(editor.camera.zoom).toBeCloseTo(1, 6);
  });

  test("what holds the board, where the focus falls as a page opens, leaves it every key but Tab", () => {
    const { host, editor, key } = setUp();
    const region = document.createElement("div");
    host.replaceWith(region);
    region.append(host);
    closing.push(() => region.remove());
    editor.select(["home"]);
    key("ArrowRight", {}, region);
    expect(editor.store.get("home")?.x).toBeGreaterThan(100);
    expect(key("Tab", {}, region)).toBe(true);
  });

  test("a field keeps its keys, and so does the page of who may not write", () => {
    const { editor, key } = setUp();
    editor.select(["home"]);
    const field = document.createElement("input");
    document.body.append(field);
    closing.push(() => field.remove());
    key("Delete", {}, field);
    expect(editor.store.get("home")?.x).toBe(100);
    const reader = setUp({ mayWrite: false });
    reader.editor.select(["home"]);
    reader.key("Delete");
    expect(reader.editor.store.get("home")?.x).toBe(100);
  });

  test("the secondary button is about what it is on", () => {
    const { host, told } = setUp();
    host.dispatchEvent(
      new MouseEvent("contextmenu", { button: 2, clientX: 150, clientY: 150, bubbles: true }),
    );
    expect(told).toEqual(["menu home"]);
  });

  test("every cursor is the product's own, never the system's", () => {
    for (const kind of ["default", "hand", "grabbing", "cross", "text", "copy"] as const)
      expect(cssOf({ kind })).toMatch(/^var\(--cursor-/);
    expect(cssOf({ kind: "rotate", angle: 0 })).toStartWith("url(");
  });

  test("a side's cursor follows the box as it turns", () => {
    const at = (degrees: number) => cssOf({ kind: "resize", angle: (degrees * Math.PI) / 180 });
    expect([0, 45, 90, 135, 180, -45].map(at)).toEqual([
      "var(--cursor-ew-resize)",
      "var(--cursor-nwse-resize)",
      "var(--cursor-ns-resize)",
      "var(--cursor-nesw-resize)",
      "var(--cursor-ew-resize)",
      "var(--cursor-nesw-resize)",
    ]);
  });
});
