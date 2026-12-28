import { describe, expect, it } from "bun:test";
import { MAX_ZOOM, MIN_ZOOM, toView } from "@app/canvas/render/camera";
import { FIT_INSET, fitView, zoomToShow } from "@/modules/boards/engine/fit";

/** "Tout voir" and the first open: the whole content in the part of the view the shell's bars leave. */

const VIEW = { width: 1440, height: 900 };

describe("fitView", () => {
  it("holds a board far taller than wide at its own zoom, never rounded down to a step", () => {
    const box = { x: 0, y: 0, w: 15_000, h: 24_000 };
    const view = fitView(box, VIEW);
    expect(view.zoom).toBeGreaterThan(0.025);
    expect(view.zoom).toBeLessThan(0.04);
  });

  it("keeps the content clear of the bars above and below it, its zones' pills included", () => {
    const box = { x: 0, y: 0, w: 15_000, h: 24_000 };
    const view = fitView(box, VIEW);
    const top = toView(view, box);
    const bottom = toView(view, { x: box.x + box.w, y: box.y + box.h });
    expect(top.y).toBeGreaterThanOrEqual(FIT_INSET.top - 0.5);
    expect(bottom.y).toBeLessThanOrEqual(VIEW.height - FIT_INSET.bottom + 0.5);
    expect(top.x).toBeGreaterThanOrEqual(FIT_INSET.left - 0.5);
    expect(bottom.x).toBeLessThanOrEqual(VIEW.width - FIT_INSET.right + 0.5);
  });

  it("centres the content in the room the bars leave", () => {
    const box = { x: -2_000, y: 500, w: 32_000, h: 5_500 };
    const view = fitView(box, VIEW);
    const top = toView(view, box);
    const bottom = toView(view, { x: box.x + box.w, y: box.y + box.h });
    const roomX = (FIT_INSET.left + VIEW.width - FIT_INSET.right) / 2;
    const roomY = (FIT_INSET.top + VIEW.height - FIT_INSET.bottom) / 2;
    expect((top.x + bottom.x) / 2).toBeCloseTo(roomX, 3);
    expect((top.y + bottom.y) / 2).toBeCloseTo(roomY, 3);
  });

  it("PRO-27: fits it beside what covers the canvas at its right", () => {
    const box = { x: 0, y: 0, w: 4_000, h: 500 };
    const view = fitView(box, VIEW, 600);
    const left = toView(view, box);
    const right = toView(view, { x: box.x + box.w, y: box.y });
    expect(left.x).toBeCloseTo(FIT_INSET.left, 3);
    expect(right.x).toBeCloseTo(VIEW.width - 600 - FIT_INSET.right, 3);
  });

  it("never enlarges a small content past its own size", () => {
    const view = fitView({ x: 0, y: 0, w: 300, h: 200 }, VIEW);
    expect(view.zoom).toBe(1);
  });
});

describe("zoomToShow (BRD-44)", () => {
  const WINDOW = { width: 1600, height: 1000 };

  it("shows another's view whole, whichever of its sides is the tighter", () => {
    expect(zoomToShow({ w: 3200, h: 1000 }, WINDOW)).toBe(0.5);
    expect(zoomToShow({ w: 1600, h: 4000 }, WINDOW)).toBe(0.25);
    expect(zoomToShow({ w: 800, h: 500 }, WINDOW)).toBe(2);
  });

  it("stays within what the board zooms to, a view of nothing included", () => {
    expect(zoomToShow({ w: 0, h: 0 }, WINDOW)).toBe(MAX_ZOOM);
    expect(zoomToShow({ w: 1e8, h: 1e8 }, WINDOW)).toBe(MIN_ZOOM);
  });
});
