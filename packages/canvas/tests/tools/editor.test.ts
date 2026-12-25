import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import type { BoardItem } from "../../src/model/board-item";
import { HandTool } from "../../src/tools/hand-tool";
import { SelectTool } from "../../src/tools/select-tool";
import type { Constraint, Follower, Tool } from "../../src/tools/tool";
import { arrow, place, screen, section, setUp, shape, snapshot } from "./boards";

const at = (item: BoardItem | undefined) => item && [item.x, item.y, item.w, item.h];
const box = shape("a", place(100, 100));

describe("a gesture", () => {
  test("whatever the hand does, Escape leaves the board, the history and the selection as they were", () => {
    const start = [
      section("s", place(0, 0, 400, 400)),
      screen("in", place(20, 20), { parentId: "s" }),
      shape("a", place(500, 100), { group: ["g"] }),
      shape("b", place(620, 100), { group: ["g"], angle: 30 }),
      arrow("c", { x: 500, y: 300 }, { x: 80, y: 60 }),
    ];
    const spot = fc.record({
      x: fc.integer({ min: 0, max: 800 }),
      y: fc.integer({ min: 0, max: 500 }),
    });
    const keys = fc.record({ shift: fc.boolean(), alt: fc.boolean(), command: fc.boolean() });
    fc.assert(
      fc.property(
        fc.constantFrom(["s"], ["a", "b"], ["c"], ["b"], ["in", "c"], []),
        spot,
        fc.array(fc.tuple(spot, keys), { minLength: 1, maxLength: 6 }),
        (selection, from, path) => {
          const { store, editor, hand, selected } = setUp(start);
          editor.step(() => editor.write([shape("a", place(500, 90), { group: ["g"] })]));
          editor.undo();
          editor.select(selection);
          const before = snapshot(store);
          const was = selected();
          hand.press(from.x, from.y, path[0]?.[1]);
          for (const [to, held] of path) hand.move(to.x, to.y, held);
          hand.key("Escape");
          expect(snapshot(store)).toEqual(before);
          expect(selected()).toEqual(was);
          expect([editor.busy, editor.history.canUndo, editor.history.canRedo]).toEqual([
            false,
            false,
            true,
          ]);
        },
      ),
    );
  });

  test("is one step of the history, however many times the hand moved", () => {
    const { store, editor, hand } = setUp([box]);
    hand.drag([150, 150], [250, 180]);
    hand.drag([250, 180], [300, 180]);
    expect(at(store.get("a"))).toEqual([250, 130, 100, 100]);
    editor.undo();
    expect(at(store.get("a"))).toEqual([200, 130, 100, 100]);
    editor.undo();
    expect(store.get("a")).toEqual(box);
    expect(editor.history.canUndo).toBe(false);
  });

  test("a hand that trembles by less than 4 pixels clicks", () => {
    const { store, hand, selected } = setUp([box]);
    hand.press(150, 150);
    hand.move(152, 152);
    hand.release(152, 152);
    expect(store.get("a")).toEqual(box);
    expect(selected()).toEqual(["a"]);
  });

  test("goes on when the tool in hand is taken again, and is given up for another", () => {
    const { store, editor, hand, selected } = setUp([box]);
    hand.press(150, 150);
    editor.take("select");
    hand.release(150, 150);
    expect(selected()).toEqual(["a"]);
    hand.press(150, 150);
    hand.move(250, 180);
    editor.take("hand");
    expect([editor.busy, editor.tool, store.get("a")]).toEqual([false, "hand", box]);
  });

  test("leaves alone what someone else changes meanwhile, and what they remove stays removed", () => {
    const { store, editor, hand, theirs } = setUp([
      box,
      shape("b", place(300, 100)),
      shape("c", place(500, 100)),
      shape("d", place(700, 100)),
    ]);
    editor.select(["a", "b", "c", "d"]);
    hand.press(150, 150);
    hand.move(170, 150);
    theirs({ ...box, x: 120, color: "#123456" });
    theirs(shape("b", place(300, 999)));
    store.transact(() => store.remove(["c"]), "remote");
    hand.move(250, 190);
    hand.release(250, 190);
    // Its colour alone was theirs: the move goes on.
    expect(store.get("a")).toMatchObject({ x: 200, y: 140, color: "#123456" });
    expect(store.get("b")).toMatchObject({ y: 999 });
    expect(store.get("c")).toBeUndefined();
    expect(store.get("d")).toMatchObject({ x: 800, y: 140 });
    editor.undo();
    expect(store.get("a")).toMatchObject({ x: 100, y: 100, color: "#123456" });
    expect(store.get("b")).toMatchObject({ y: 999 });
  });

  test("the secondary button, let go during a drag, does not end it", () => {
    const { editor, hand } = setUp([box]);
    hand.press(150, 150);
    hand.move(200, 150);
    hand.press(200, 150, { button: 2 });
    hand.release(200, 150, { button: 2 });
    expect(editor.busy).toBe(true);
    hand.release(200, 150);
    expect(editor.busy).toBe(false);
  });
});

describe("what is plugged in", () => {
  test("a tool draws, by its letter, and hands over to the first one", () => {
    const pen: Tool = {
      id: "box",
      letter: "r",
      cursor: { kind: "cross" },
      press: (_, editor) => ({
        drag: ({ board: from }) => ({
          move: ({ board: to }) =>
            editor.write([shape("new", place(from.x, from.y, to.x - from.x, to.y - from.y))]),
          end: () => {
            editor.select(["new"]);
            editor.take();
          },
        }),
      }),
    };
    const { store, editor, hand, selected } = setUp([], { tools: [new SelectTool(), pen] });
    expect(hand.key("r")).toBe(true);
    expect(editor.cursor).toEqual({ kind: "cross" });
    hand.drag([10, 10], [60, 40]);
    expect(at(store.get("new"))).toEqual([10, 10, 50, 30]);
    expect([editor.tool, selected()]).toEqual(["select", ["new"]]);
    editor.undo();
    expect(store.size).toBe(0);
    expect(editor.history.canUndo).toBe(false);
  });

  test("a constraint bends a move, shows why, and writes at its end in the same step", () => {
    const asked: string[][] = [];
    const snap: Constraint = (held, editor) => {
      asked.push([held.kind, ...held.ids]);
      return {
        adjust: (delta, boxAt) =>
          Math.abs(boxAt(delta).x - 200) < 8
            ? {
                delta: { x: delta.x + 200 - boxAt(delta).x, y: delta.y },
                guides: [{ from: { x: 200, y: 0 }, to: { x: 200, y: 500 } }],
              }
            : null,
        drop: () => editor.write([{ ...(editor.store.get("a") as BoardItem), parentId: "s" }]),
      };
    };
    const { store, editor, hand } = setUp([box, section("s", place(900, 900))], {
      constraints: [snap],
    });
    hand.press(150, 150);
    hand.move(245, 150);
    expect(store.get("a")?.x).toBe(200);
    expect(editor.interaction.guides).toHaveLength(1);
    hand.release(245, 150);
    expect(editor.interaction.guides).toHaveLength(0);
    expect(store.get("a")?.parentId).toBe("s");
    expect(asked).toEqual([["move", "a"]]);
    editor.undo();
    expect(store.get("a")).toEqual(box);
  });

  test("a follower writes with each change, and the gesture does not take it for someone else's", () => {
    const follow: Follower = ({ put }, editor) => {
      const line = editor.store.get("line");
      const held = put.find(({ id }) => id === "a");
      if (held && line) editor.store.put([{ ...line, x: held.x, y: held.y }]);
    };
    const line = arrow("line", { x: 100, y: 100 }, { x: 50, y: 50 });
    const { store, editor, hand } = setUp([box, line], { followers: [follow] });
    editor.select(["a", "line"]);
    hand.drag([190, 190], [290, 190]);
    expect(store.get("line")?.x).toBe(200);
    hand.key("ArrowRight");
    expect(store.get("line")?.x).toBe(201);
    editor.undo();
    editor.undo();
    expect(store.get("line")).toEqual(line);
  });
});

describe("the view", () => {
  test("a drag held at its edge scrolls the board, what is held staying under the hand", () => {
    const { store, editor, hand } = setUp([box]);
    editor.setSize({ width: 400, height: 400 });
    hand.press(150, 150);
    hand.move(399, 150);
    const x = store.get("a")?.x ?? 0;
    expect(editor.tick(0)).toBe(true);
    for (let time = 16; time <= 160; time += 16) editor.tick(time);
    expect(editor.camera.x).toBeGreaterThan(100);
    expect(store.get("a")?.x).toBeCloseTo(x + editor.camera.x, -1);
    hand.release(399, 150);
    expect(editor.tick(176)).toBe(false);
  });

  test("thrown, the board runs on, slows and stops; a hand that waited throws nothing", () => {
    const { editor, hand } = setUp([]);
    editor.take("hand");
    hand.press(200, 200);
    hand.move(230, 200);
    hand.move(260, 200);
    hand.release(260, 200);
    const left = editor.camera.x;
    expect(left).toBe(-60);
    let frames = 0;
    for (let time = 0; editor.tick(time) && frames < 1000; time += 16) frames++;
    expect(editor.camera.x).toBeLessThan(left - 100);
    expect(frames).toBeLessThan(200);
    hand.rest();
    hand.press(200, 200);
    hand.move(260, 200);
    hand.rest();
    hand.release(260, 200);
    expect(editor.tick(0)).toBe(false);
  });

  test("thrown by who asked for less motion, the board stops where the hand left it", () => {
    const { editor, hand } = setUp([], { tools: [new HandTool(() => false)] });
    hand.press(200, 200);
    hand.move(230, 200);
    hand.release(260, 200);
    expect(editor.camera.x).toBe(-60);
    expect(editor.tick(0)).toBe(false);
  });

  test("the space bar lends the hand, and gives the tool back", () => {
    const { store, editor, hand } = setUp([box]);
    hand.key(" ");
    expect(editor.cursor).toEqual({ kind: "hand" });
    hand.drag([150, 150], [200, 150]);
    expect([editor.camera.x, store.get("a")]).toEqual([-50, box]);
    editor.keyUp({ key: " ", repeat: false, shift: false, alt: false, command: false });
    expect(editor.cursor).toEqual({ kind: "default" });
  });

  describe("the wheel, at the pace tuned by hand", () => {
    const none = { shift: false, alt: false, command: false, pinch: false };
    const view = { x: 150, y: 150 };

    test("a pinch doubles the zoom every 45, what is under it staying there", () => {
      const { editor } = setUp([box]);
      editor.wheel({ ...none, view, dx: 0, dy: -45, pinch: true });
      const { x, zoom } = editor.camera;
      expect(zoom).toBeCloseTo(2, 6);
      expect(x + 150 / zoom).toBeCloseTo(150, 6);
      editor.wheel({ ...none, view, dx: 0, dy: 900, pinch: true });
      expect(editor.camera.zoom).toBeCloseTo(0.2, 6);
    });

    test("a wheel turned with the key zooms by a quarter step at most", () => {
      const { editor } = setUp([box]);
      editor.wheel({ ...none, view, dx: 0, dy: -100, command: true });
      expect(editor.camera.zoom).toBeCloseTo(Math.exp(0.25), 6);
      editor.wheel({ ...none, view, dx: 0, dy: 18, command: true });
      expect(editor.camera.zoom).toBeCloseTo(Math.exp(0.15), 6);
    });

    test("a mouse's notch goes there in a few frames, what is under it staying there", () => {
      const { editor } = setUp([box]);
      editor.wheel({ ...none, view, dx: 0, dy: -100, command: true, glides: true });
      const whole = Math.exp(0.25);
      const seen = [editor.camera.zoom];
      for (let time = 0; editor.tick(time) && seen.length < 100; time += 16) {
        const { x, zoom } = editor.camera;
        seen.push(zoom);
        expect(x + 150 / zoom).toBeCloseTo(150, 6);
      }
      expect(seen[0]).toBeGreaterThan(1);
      expect(seen[0]).toBeLessThan(whole);
      expect(seen).toEqual([...seen].sort((one, other) => one - other));
      expect(seen.length).toBeLessThan(25);
      expect(editor.camera.zoom).toBeCloseTo(whole, 6);
    });

    test("notches told while one goes on add up, and a press or a look from elsewhere ends them", () => {
      const { editor } = setUp([box]);
      const notch = () => editor.wheel({ ...none, view, dx: 0, dy: 100, glides: true });
      const run = () => {
        for (let time = 0; editor.tick(time); time += 16);
      };
      notch();
      editor.tick(0);
      notch();
      run();
      expect(editor.camera.y).toBeCloseTo(360, 6);
      notch();
      editor.look({ x: 0, y: 0, zoom: 1 });
      run();
      expect(editor.camera).toEqual({ x: 0, y: 0, zoom: 1 });
      notch();
      const { y } = editor.camera;
      editor.press({ ...none, view, time: 0 });
      run();
      expect(editor.camera.y).toBe(y);
    });

    test("alone it moves the board 1.8 times its own distance, sideways with Shift", () => {
      const { editor } = setUp([box]);
      editor.wheel({ ...none, view, dx: 10, dy: 20 });
      expect([editor.camera.x, editor.camera.y]).toEqual([18, 36]);
      editor.wheel({ ...none, view, dx: 0, dy: 20, shift: true });
      expect([editor.camera.x, editor.camera.y]).toEqual([54, 36]);
    });
  });
});
