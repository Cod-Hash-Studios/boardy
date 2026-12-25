import { afterEach, describe, expect, test } from "bun:test";
import type { StyleValues } from "@app/types/modules/screens/channel";
import { waitFor } from "@testing-library/react";
import {
  ElementGrips,
  type ElementSpaces,
  type ElementStyle,
  type ScreenSeenAt,
} from "../../../../src/modules/boards/canvas/element-grips";

const SHA = "a".repeat(64);
const closing: (() => void)[] = [];

afterEach(() => {
  for (const close of closing.splice(0)) close();
  document.body.replaceChildren();
});

/** A card of 300 × 200 in its page, 20 of padding above and below, 30 aside, 10 between two rows. */
const CARD: ElementSpaces = {
  sha256: SHA,
  at: 7,
  frame: { x: 10, y: 10, w: 300, h: 200 },
  seen: { x: 10, y: 10, w: 300, h: 200 },
  over: true,
  spaces: [
    { is: "padding-top", x: 10, y: 10, w: 300, h: 20 },
    { is: "padding-right", x: 280, y: 10, w: 30, h: 200 },
    { is: "padding-bottom", x: 10, y: 190, w: 300, h: 20 },
    { is: "padding-left", x: 10, y: 10, w: 30, h: 200 },
    { is: "row-gap", x: 40, y: 100, w: 240, h: 10 },
  ],
  gap: { row: 10, column: 10 },
  radius: 12,
};

/** The board's handles over a screen seen at half its size, the card of its page selected. */
function setUp(box: Partial<ElementSpaces> = {}, at: ScreenSeenAt | null = SEEN) {
  const tried: (StyleValues | null)[] = [];
  const set: ElementStyle[] = [];
  const grips = new ElementGrips({
    placeOf: () => at,
    onReach: () => {},
    onLeave: () => {},
    onTry: (_, __, values) => tried.push(values),
    onSet: (_, style) => set.push(style),
  });
  document.body.append(grips.root);
  closing.push(() => grips.close());
  const select = (selected: number[], sha256 = SHA) =>
    grips.select("home", { sha256, hover: null, selected });
  select([CARD.at]);
  const tell = (more: Partial<ElementSpaces> = {}) =>
    grips.tell("home", { ...CARD, ...box, ...more });
  tell();
  const laid = () =>
    [...grips.root.querySelectorAll<HTMLElement>("[data-grip]")].map((one) => one.dataset.grip);
  const grip = (is: string) => {
    const one = grips.root.querySelector<HTMLElement>(`[data-grip="${is}"]`);
    if (!one) throw new Error(`no ${is}`);
    return one;
  };
  const point = (is: string, type: string, x: number, y: number, keys: PointerEventInit = {}) =>
    grip(is).dispatchEvent(
      new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, ...keys }),
    );
  /** Moved by that much of the window from where it was taken. */
  const move = (is: string, right: number, down: number, keys?: PointerEventInit) =>
    point(is, "pointermove", 100 + right, 100 + down, keys);
  const pull = (is: string, right: number, down: number, keys?: PointerEventInit) => {
    point(is, "pointerdown", 100, 100);
    move(is, right, down, keys);
  };
  const letGo = (is: string) => point(is, "pointerup", 100, 100);
  return { grips, select, tell, laid, tried, set, pull, move, letGo };
}

const SEEN: ScreenSeenAt = { x: 0, y: 0, w: 195, h: 422, zoom: 0.5 };

describe("BRD-67: an element's handles", () => {
  test("one dragged is seen on the page as it goes, in its own pixels, and written once let go", () => {
    const { tried, set, pull, letGo } = setUp();
    pull("padding-left", 4, 40);
    expect(tried).toEqual([{ "padding-left": "38px" }]);
    expect(set).toEqual([]);
    letGo("padding-left");
    expect(set).toEqual([{ sha256: SHA, at: 7, values: { "padding-left": "38px" } }]);
  });

  test("Alt sets the side it faces, with Shift the four, Shift alone by tens; none goes under nothing", () => {
    const { tried, pull, move } = setUp();
    pull("padding-bottom", 0, -2, { altKey: true });
    move("padding-bottom", 0, -2, { altKey: true, shiftKey: true });
    move("padding-bottom", 0, -4, { shiftKey: true });
    move("padding-bottom", 0, 400);
    expect(tried).toEqual([
      { "padding-bottom": "24px", "padding-top": "24px" },
      {
        "padding-top": "24px",
        "padding-right": "24px",
        "padding-bottom": "24px",
        "padding-left": "24px",
      },
      { "padding-bottom": "30px" },
      { "padding-bottom": "0px" },
    ]);
  });

  test("a gap keeps the other way's, and the corners never pass half the element", () => {
    const { tried, pull } = setUp({ gap: { row: 10, column: 16 } });
    pull("row-gap", 0, 3);
    pull("border-radius", 500, 500);
    expect(tried).toEqual([{ gap: "16px 16px" }, { "border-radius": "100px" }]);
  });

  test("Escape gives it up, and so does its file written meanwhile", () => {
    const { tried, set, pull, letGo, tell } = setUp();
    pull("padding-top", 0, 5);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    letGo("padding-top");
    pull("padding-top", 0, 5);
    tell({ sha256: "b".repeat(64) });
    expect(tried).toEqual([{ "padding-top": "30px" }, null, { "padding-top": "30px" }, null]);
    expect(set).toEqual([]);
  });

  test("brought back to what it was, or only pressed, nothing is written", () => {
    const { tried, set, pull, move, letGo } = setUp();
    pull("padding-left", 4, 0);
    move("padding-left", 0, 0);
    letGo("padding-left");
    expect(tried).toEqual([{ "padding-left": "38px" }, null]);
    pull("padding-left", 0, 0);
    letGo("padding-left");
    expect(set).toEqual([]);
  });

  test("none shows on the page's word alone: not selected, not that file, no right, off its screen", () => {
    const one = setUp();
    expect(one.laid()).toHaveLength(9);
    one.select([8]);
    expect(one.laid()).toEqual([]);
    one.select([CARD.at], "b".repeat(64));
    expect(one.laid()).toEqual([]);
    one.select([CARD.at]);
    expect(one.laid()).toHaveLength(9);
    expect(setUp({}, null).laid()).toEqual([]);
    const away = { x: 10, y: 5000, w: 300, h: 200 };
    const spaces = [{ is: "padding-top" as const, ...away }];
    expect(setUp({ frame: away, seen: away, spaces }).laid()).toEqual([]);
  });

  test("another screen's page neither takes them away nor lets go of the one held", () => {
    const { grips, laid, set, pull, letGo } = setUp();
    grips.tell("elsewhere", CARD);
    expect(laid()).toHaveLength(9);
    pull("padding-left", 4, 0);
    grips.tell("elsewhere", { ...CARD, at: 9 });
    letGo("padding-left");
    expect(set).toEqual([{ sha256: SHA, at: 7, values: { "padding-left": "38px" } }]);
  });

  test("the value beside the hand is the one written, whatever the page makes of it", () => {
    const { grips, tell, pull } = setUp();
    const value = () => grips.root.querySelector("[data-grip-value]")?.textContent;
    pull("padding-left", 4, 0);
    expect(value()).toBe("38");
    tell({ over: true });
    expect(value()).toBe("38");
  });

  test("they leave once the pointer has, on an element that goes on moving too", async () => {
    const { laid, tell } = setUp();
    let y = 10;
    const moving = setInterval(() => tell({ over: false, frame: { ...CARD.frame, y: y++ } }), 20);
    try {
      await waitFor(() => expect(laid()).toEqual([]));
    } finally {
      clearInterval(moving);
    }
  });
});
