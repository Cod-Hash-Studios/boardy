import type { Bounds } from "@app/canvas/geometry/bounds";
import type { Shape } from "@app/canvas/model/board-item";

/** What the bar puts on the board ready to be written on (BRD-52). */
export type NoteKind = "sticky" | "tag";

const NOTES = {
  sticky: { w: 200, h: 160, fill: "#ffe58f" },
  tag: { w: 140, h: 40, fill: "#c7d2fe" },
} as const satisfies Record<NoteKind, { w: number; h: number; fill: string }>;

/** How far it steps aside from what is there, and how many times. */
const [ASIDE, TRIES] = [24, 20];

/** A sticky note or a tag about a point of the board, beside what lies there already. */
export function noteAt(
  kind: NoteKind,
  middle: { readonly x: number; readonly y: number },
  id: string,
  isTaken: (box: Bounds) => boolean,
): Shape {
  const { w, h, fill } = NOTES[kind];
  const y = Math.round(middle.y - h / 2);
  let x = Math.round(middle.x - w / 2);
  for (let tries = 0; tries < TRIES && isTaken({ x, y, w, h }); tries++) x += ASIDE;
  return {
    ...{ id, typeName: "object", kind: "shape", parentId: null, x, y, w, h },
    ...{ shape: "rectangle", color: fill, fill, round: true, align: "start" },
  };
}
