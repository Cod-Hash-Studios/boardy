import { describe, expect, test } from "bun:test";
import type { Shape } from "@app/canvas/model/board-item";
import { lookOf, sized, styled } from "../../../../src/modules/boards/canvas/look";
import { DRAWING_CHOICES } from "../../../../src/stores/board-preferences";

const place = {
  typeName: "object",
  parentId: null,
  color: null,
  x: 0,
  y: 0,
  w: 100,
  h: 50,
} as const;
const box: Shape = { ...place, id: "box", kind: "shape", shape: "rectangle", width: 4, unit: 8 };

describe("the panel's choices, on what is selected", () => {
  test("a choice that is the default is not named", () => {
    const filled = styled(box, { fill: "#ff0000", round: true, dash: "dashed", width: 2 });
    expect(filled).toEqual({
      ...box,
      fill: "#ff0000",
      round: true,
      dash: "dashed",
      width: 2,
      unit: undefined,
    });
    expect(styled(filled, { fill: null, round: false, dash: "solid" })).toEqual({
      ...place,
      id: "box",
      kind: "shape",
      shape: "rectangle",
      width: 2,
    });
  });

  test("a kind that has no such look is left as it is", () => {
    expect(styled(box, { font: "hand", size: 36, head: "none" })).toEqual(box);
  });

  test("the words of a shape take a face, a size and a side, its box as it was", () => {
    const worded = { ...box, text: "Pay" };
    const set = styled(worded, { font: "code", size: 28, align: "start" });
    expect(set).toEqual({ ...worded, font: "code", size: 28, align: "start" });
    expect(styled(set, { font: "plain", size: 20, align: "center" })).toEqual(worded);
  });

  test("an arrow goes straight, curved or by elbows, with a head at either end or none", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 50 },
    ];
    const arrow = { ...place, id: "a", kind: "arrow", points, fromId: null, toId: null } as const;
    const set = styled(arrow, { route: "elbow", tail: "arrow" });
    expect(set).toEqual({ ...arrow, route: "elbow", tail: "arrow" });
    expect(styled(set, { route: "straight", tail: "none" })).toEqual(arrow);
    expect(styled(box, { route: "curve", tail: "arrow" })).toEqual(box);
    // What the next one drawn takes, its defaults unnamed.
    expect(lookOf(DRAWING_CHOICES).arrow).toEqual({ color: null });
    expect(lookOf({ ...DRAWING_CHOICES, route: "curve", tail: "arrow" }).arrow).toEqual({
      color: null,
      route: "curve",
      tail: "arrow",
    });
  });

  test("a text sized anew takes the room it asks for", () => {
    const note = { ...place, id: "n", kind: "note", text: "Pay" } as const;
    expect(styled(note, { size: 36 })).toMatchObject({ size: 36, w: 180, h: 90 });
  });

  test("a size typed keeps an image's proportions, and stretches a line's points", () => {
    const image = { ...place, id: "i", kind: "image", fileKey: "f" } as const;
    expect(sized(image, { w: 200 })).toMatchObject({ w: 200, h: 100 });
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    const flat = { ...place, id: "l", kind: "draw", points, h: 0 } as const;
    expect(sized(flat, { w: 50, h: 80 })).toMatchObject({
      w: 50,
      h: 0,
      points: [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
      ],
    });
  });
});
