import type { Point } from "../../src/geometry/bounds";
import type { Arrow, BoardItem, Screen, Section, Shape } from "../../src/model/board-item";
import { RecordStore } from "../../src/model/record-store";
import { Editor, type EditorParts } from "../../src/tools/editor";
import { HandTool } from "../../src/tools/hand-tool";
import { LassoTool } from "../../src/tools/lasso-tool";
import { SelectTool } from "../../src/tools/select-tool";
import type { KeyInput, PointerInput } from "../../src/tools/tool";

export const place = (x: number, y: number, w = 100, h = 100) => ({ x, y, w, h });
type At = ReturnType<typeof place>;

export const section = (id: string, at: At, more: Partial<Section> = {}): Section => ({
  id,
  typeName: "section",
  name: id,
  color: null,
  parentId: null,
  ...at,
  ...more,
});

export const screen = (id: string, at: At, more: Partial<Screen> = {}): Screen => ({
  id,
  typeName: "screen",
  name: id,
  parentId: null,
  ...at,
  ...more,
});

export const shape = (id: string, at: At, more: Partial<Shape> = {}): Shape => ({
  id,
  typeName: "object",
  kind: "shape",
  shape: "rectangle",
  fill: "#ff0000",
  color: null,
  parentId: null,
  ...at,
  ...more,
});

export const arrow = (id: string, from: Point, to: Point, more: Partial<Arrow> = {}): Arrow => ({
  id,
  typeName: "object",
  kind: "arrow",
  color: null,
  parentId: null,
  ...place(from.x, from.y, Math.abs(to.x), Math.abs(to.y)),
  points: [{ x: 0, y: 0 }, to],
  fromId: null,
  toId: null,
  ...more,
});

const NO_KEYS = { shift: false, alt: false, command: false };

/** An editor over a board, its camera at the board's own zero and full size, and a hand to drive it. */
export function setUp(items: readonly BoardItem[], parts: Partial<EditorParts> = {}) {
  const store = new RecordStore<BoardItem>();
  store.transact(() => store.put(items), "remote");
  let made = 0;
  const editor = new Editor({
    store,
    tools: [new SelectTool(), new HandTool(), new LassoTool()],
    newId: () => `new-${++made}`,
    ...parts,
  });
  editor.setSize({ width: 4000, height: 4000 });
  const theirs = (item: BoardItem) => store.transact(() => store.put([item]), "remote");
  const selected = () => [...editor.selection.ids].sort();
  return { store, editor, hand: handOn(editor), theirs, selected };
}

/** A pointer and keys that drive an editor, 16 ms from a move to the next. */
export function handOn(editor: Editor) {
  let time = 0;
  const input = (x: number, y: number, more: Partial<PointerInput>): PointerInput => {
    time += 16;
    return { ...NO_KEYS, view: { x, y }, time, ...more };
  };
  const hand = {
    /** Long enough after the last press for the next not to be its double. */
    rest: () => {
      time += 1000;
    },
    now: () => time,
    press: (x: number, y: number, more = {}) => editor.press(input(x, y, more)),
    move: (x: number, y: number, more = {}) => editor.move(input(x, y, more)),
    release: (x: number, y: number, more = {}) => editor.release(input(x, y, more)),
    click: (x: number, y: number, more = {}) => {
      hand.rest();
      hand.press(x, y, more);
      hand.release(x, y, more);
    },
    double: (x: number, y: number) => {
      hand.click(x, y);
      hand.press(x, y);
      hand.release(x, y);
    },
    drag: (from: readonly [number, number], to: readonly [number, number], more = {}) => {
      hand.rest();
      hand.press(...from, more);
      hand.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, more);
      hand.move(...to, more);
      hand.release(...to, more);
    },
    key: (key: string, more: Partial<KeyInput> = {}) =>
      editor.key({ ...NO_KEYS, key, repeat: false, ...more }),
  };
  return hand;
}

export function snapshot(store: RecordStore<BoardItem>): Record<string, BoardItem> {
  return Object.fromEntries([...store.values()].map((item) => [item.id, item]));
}

/** 551 sections nested four deep, 1,000 screens in them, and 900 drawings over them. */
export function realBoard(): BoardItem[] {
  const items: BoardItem[] = [];
  for (let zone = 0; zone < 19; zone++) {
    const x = (zone % 5) * 5000;
    const y = Math.floor(zone / 5) * 4000;
    items.push(section(`z${zone}`, place(x, y, 4600, 3600)));
    for (let n = 0; n < 4; n++) {
      const outer = `z${zone}-${n}`;
      const at = { x: x + 100 + n * 1120, y: y + 100 };
      items.push(section(outer, place(at.x, at.y, 1080, 3400), { parentId: `z${zone}` }));
      for (let m = 0; m < 2; m++) {
        const middle = `${outer}-${m}`;
        const top = at.y + 60 + m * 1660;
        items.push(section(middle, place(at.x + 40, top, 1000, 1600), { parentId: outer }));
        for (let k = 0; k < 2; k++) {
          const inner = `${middle}-${k}`;
          const row = top + 40 + k * 780;
          items.push(section(inner, place(at.x + 80, row, 920, 740), { parentId: middle }));
          for (let s = 0; s < 4; s++) {
            const spot = place(at.x + 100 + s * 225, row + 40, 210, 600);
            items.push(screen(`${inner}-s${s}`, spot, { parentId: inner }));
          }
        }
      }
    }
  }
  const screens = items.filter(({ typeName }) => typeName === "screen").slice(0, 1000);
  const drawings = Array.from({ length: 900 }, (_, n): BoardItem => {
    const over = screens[n % screens.length] ?? place(0, 0);
    if (n % 3 === 0) {
      return arrow(`o${n}`, { x: over.x + 140, y: over.y + 300 }, { x: 300, y: 40 });
    }
    return shape(`o${n}`, place(over.x + 20, over.y + 610 + (n % 3) * 20, 60, 18));
  });
  return [...items.filter(({ typeName }) => typeName === "section"), ...screens, ...drawings];
}
