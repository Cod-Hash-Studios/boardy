import { pathOf } from "../src/arrows/arrows";
import type { BoardObject } from "../src/model/board-item";
import type { Drawing, Frame, Screen } from "../src/render/scene";
import type { Picture } from "../src/render/tiles";

const SCREEN = { w: 1440, h: 900 };
const GAP = 120;
/** Screens in a section, laid five across. */
const HELD = 10;
const ACROSS = 5;

export type TrialScreen = Omit<Screen, "version" | "pictures">;

/** A board of `count` screens in sections of ten, the sections laid on a square. */
export function trialBoard(count: number): { frames: Frame[]; screens: TrialScreen[] } {
  const frames: Frame[] = [];
  const screens: TrialScreen[] = [];
  const sections = Math.ceil(count / HELD);
  const columns = Math.ceil(Math.sqrt(sections / 3));
  const section = {
    w: ACROSS * (SCREEN.w + GAP) + GAP,
    h: (HELD / ACROSS) * (SCREEN.h + GAP) + GAP,
  };
  for (let s = 0; s < sections; s++) {
    const x = (s % columns) * (section.w + 2 * GAP);
    const y = Math.floor(s / columns) * (section.h + 2 * GAP);
    frames.push({
      id: `section-${s}`,
      name: `Section ${s + 1}, its flow`,
      x,
      y,
      ...section,
      kind: "section",
      fill: 0xe4e0d8,
      pill: 0xe4e0d8,
      pillInk: 0x333333,
      band: 320,
      order: 0,
    });
    for (let i = 0; i < HELD && screens.length < count; i++) {
      screens.push({
        id: `screen-${screens.length}`,
        name: `screen-${screens.length}.html`,
        nameEnd: 0,
        x: x + GAP + (i % ACROSS) * (SCREEN.w + GAP),
        y: y + GAP + Math.floor(i / ACROSS) * (SCREEN.h + GAP),
        ...SCREEN,
        order: 1,
      });
    }
  }
  return { frames, screens };
}

/** Where the drawings are laid from one to the next, over the screens. */
const CELL = { w: 420, h: 300 };

/** `count` drawn objects of every kind, on a square: a card and its words, an arrow, a stroke, an image. */
export function trialDrawings(count: number, pictures: readonly (readonly Picture[])[]): Drawing[] {
  const columns = Math.ceil(Math.sqrt(count * 1.6));
  return Array.from({ length: count }, (_, index) => {
    const x = (index % columns) * CELL.w;
    const y = Math.floor(index / columns) * CELL.h;
    const object = objectAt(index, x, y);
    return {
      object,
      order: 2 + index,
      ink: 0x1f2937,
      wordsInk: 0x111827,
      ...(object.kind === "arrow" ? { path: pathOf(object, undefined, undefined) } : {}),
      ...(object.kind === "image" ? { pictures: pictures[index % pictures.length] ?? [] } : {}),
    };
  });
}

function objectAt(index: number, x: number, y: number): BoardObject {
  const base = {
    id: `object-${index}`,
    typeName: "object",
    parentId: null,
    color: null,
    x,
    y,
  } as const;
  const text = `Note ${index}, what the flow asks`;
  switch (index % 8) {
    case 0:
      return { ...base, kind: "note", w: 330, h: 50, text: `${text}\nand its second line` };
    case 1:
      return {
        ...base,
        kind: "arrow",
        w: 300,
        h: 120,
        fromId: null,
        toId: null,
        points: [
          { x: 0, y: 0 },
          { x: 300, y: 120 },
        ],
        width: 2,
        route: index % 16 === 1 ? "elbow" : "curve",
        label: { text: "then" },
      };
    case 2:
      return {
        ...base,
        kind: "draw",
        w: 300,
        h: 100,
        width: 4,
        points: Array.from({ length: 80 }, (_, at) => ({
          x: at * 4,
          y: 50 + 50 * Math.sin(at / 6 + index),
        })),
      };
    case 3:
      return { ...base, kind: "image", w: 288, h: 180, fileKey: `file-${index}` };
    case 4:
      return { ...base, kind: "shape", w: 200, h: 120, shape: "ellipse", dash: "dashed" };
    case 5:
      return { ...base, kind: "shape", w: 200, h: 140, shape: "diamond", fill: "#bfdbfe" };
    default:
      return {
        ...base,
        kind: "shape",
        w: 300,
        h: 180,
        shape: "rectangle",
        fill: index % 8 === 6 ? "#fde68a" : "#bbf7d0",
        round: true,
        text,
        marks: [{ from: 0, to: 4, bold: true }],
      };
  }
}
