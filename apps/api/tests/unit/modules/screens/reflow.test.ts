import { describe, expect, it } from "bun:test";
import { BOARD_LAYOUT } from "@app/types/modules/boards/layout";
import { type FlowBox, reflow } from "../../../../src/modules/screens/reflow";
import { nextPlace } from "../../../../src/modules/screens/service/screens";

const L = BOARD_LAYOUT;
const W = 390;
const H = 844;
/** From a row's top to the next row's: a screen, its gap and the next name band. */
const ROW = H + L.rowGap + L.nameBand;
const TOP = L.titleBand + L.nameBand;

const screen = (id: string, parentId: string | null, x: number, y: number, h = H): FlowBox => ({
  id,
  kind: "screen",
  parentId,
  x,
  y,
  w: W,
  h,
});
const col = (i: number) => L.sectionPadding + i * (W + L.screenGap);

/** A section of two columns and two rows, sized to its grid as the seed sizes it. */
function grid(): FlowBox[] {
  return [
    {
      id: "S",
      kind: "section",
      parentId: null,
      x: 0,
      y: 0,
      w: 2 * W + 3 * 64,
      h: TOP + ROW + H + 64,
    },
    screen("A", "S", col(0), TOP),
    screen("B", "S", col(1), TOP),
    screen("C", "S", col(0), TOP + ROW),
    screen("D", "S", col(1), TOP + ROW),
  ];
}

describe("a screen measured taller re-lays its page", () => {
  it("pushes the row below whole, by its tallest, and grows its section to hold it", () => {
    const moved = reflow(grid(), { id: "A", h: 3000 });
    expect(moved.get("A")).toEqual({ y: TOP, h: 3000 });
    // D sits under B, not under A: its row moves with C all the same.
    expect(moved.get("C")?.y).toBe(TOP + 3000 + L.rowGap + L.nameBand);
    expect(moved.get("D")?.y).toBe(TOP + 3000 + L.rowGap + L.nameBand);
    expect(moved.has("B")).toBe(false);
    expect(moved.get("S")).toEqual({
      y: 0,
      h: TOP + 3000 + L.rowGap + L.nameBand + H + L.sectionPadding,
    });
  });

  it("takes a drawing along with the section holding it, and leaves the page's own", () => {
    const section = (id: string, y: number): FlowBox => ({
      ...(grid()[0] as FlowBox),
      id,
      y,
      h: TOP + H + L.sectionPadding,
    });
    const under = TOP + H + L.sectionPadding + L.sectionGap;
    const drawing = (id: string, parentId: string | null): FlowBox => ({
      ...screen(id, parentId, 0, under + 10, 40),
      kind: "object",
    });
    const boxes = [
      section("S", 0),
      screen("A", "S", col(0), TOP),
      section("T", under),
      screen("B", "T", col(0), under + TOP),
      drawing("held", "T"),
      drawing("loose", null),
    ];
    const moved = reflow(boxes, { id: "A", h: H + 500 });
    expect(moved.get("T")?.y).toBe(under + 500);
    expect(moved.get("held")).toEqual({ y: under + 510, h: 40 });
    expect(moved.has("loose")).toBe(false);
  });

  it("moves nothing below a row whose tallest screen still holds it", () => {
    const below = TOP + 2000 + L.rowGap + L.nameBand;
    const boxes = grid().map((box) => {
      if (box.id === "B") return { ...box, h: 2000 };
      if (box.id === "C" || box.id === "D") return { ...box, y: below };
      if (box.id === "S") return { ...box, h: below + H + L.sectionPadding };
      return box;
    });
    const moved = reflow(boxes, { id: "A", h: 1500 });
    expect([...moved.keys()]).toEqual(["A"]);
  });

  it("pushes a screen in its shadow, out of any row: a column, or a screen dragged a pixel off", () => {
    const boxes: FlowBox[] = [
      screen("A", null, 0, 96),
      screen("B", null, 500, 96, 2000),
      // Under A, closer than B's bottom: a column laid by hand.
      screen("C", null, 0, 96 + H + 160),
      // A pixel lower than its row, under A still.
      screen("E", null, 0, 96 + H + 160 + ROW + 1),
    ];
    const moved = reflow(boxes, { id: "A", h: 1500 });
    expect(moved.get("C")?.y).toBe(96 + 1500 + 160);
    // Pushed by C, the pixel it stood off its row taken up by the layout's gap.
    expect(moved.get("E")?.y).toBe(96 + 1500 + 160 + ROW);
    expect(moved.has("B")).toBe(false);
  });

  it("grows the holders up to the page, pushing a section below with what it holds", () => {
    const boxes: FlowBox[] = [
      { id: "Z", kind: "zone", parentId: null, x: 0, y: 0, w: 4000, h: 3000 },
      { id: "S1", kind: "section", parentId: "Z", x: 128, y: 128, w: 518, h: TOP + H + 64 },
      { id: "S2", kind: "section", parentId: "Z", x: 800, y: 128, w: 518, h: TOP + H + 64 },
      {
        id: "S3",
        kind: "section",
        parentId: "Z",
        x: 128,
        y: 128 + TOP + H + 64 + 128,
        w: 518,
        h: TOP + H + 64,
      },
      screen("A", "S1", 192, 128 + TOP),
      screen("B", "S3", 192, 128 + TOP + H + 64 + 128 + TOP),
      screen("R", null, 0, 3000 + L.zoneGap + 96),
    ];
    const moved = reflow(boxes, { id: "A", h: 3000 });
    const grown = 3000 - H;
    expect(moved.get("S1")?.h).toBe(TOP + 3000 + 64);
    expect(moved.has("S2")).toBe(false);
    expect(moved.get("S3")?.y).toBe(128 + TOP + H + 64 + 128 + grown);
    // What S3 holds moves with it.
    expect(moved.get("B")?.y).toBe(128 + TOP + H + 64 + 128 + TOP + grown);
    const zoneBottom = 128 + TOP + H + 64 + 128 + grown + TOP + H + 64 + L.zonePadding;
    expect(moved.get("Z")).toEqual({ y: 0, h: zoneBottom });
    // The page's own row below the zone: pushed by the zone's growth, its gap kept.
    expect(moved.get("R")?.y).toBe(zoneBottom + L.zoneGap + L.nameBand);
  });

  it("grows a section around a screen just placed past its bottom", () => {
    const boxes = [...grid(), screen("N", "S", col(0), TOP + 2 * ROW, 0)];
    const moved = reflow(boxes, { id: "N", h: H });
    expect(moved.get("S")?.h).toBe(TOP + 2 * ROW + H + L.sectionPadding);
  });

  it("leaves the board's objects where they are", () => {
    const boxes: FlowBox[] = [
      ...grid(),
      { id: "note", kind: "object", parentId: null, x: col(0), y: TOP + ROW, w: 200, h: 200 },
    ];
    expect(reflow(boxes, { id: "A", h: 3000 }).has("note")).toBe(false);
  });

  it("reads a board at the bench's size, 500 screens and 660 sections, in work linear in its boxes", () => {
    // 660 containers, 110 zones side by side with five sections each in a column, and 500 screens.
    const boxes: FlowBox[] = [];
    let screens = 0;
    for (let z = 0; z < 110; z++) {
      const zx = z * 1200;
      boxes.push({
        id: `z${z}`,
        kind: "zone",
        parentId: null,
        x: zx,
        y: 0,
        w: 1000,
        h: 5 * 1600 + 256,
      });
      for (let s = 0; s < 5; s++) {
        const sy = 128 + s * 1600;
        boxes.push({
          id: `z${z}s${s}`,
          kind: "section",
          parentId: `z${z}`,
          x: zx + 128,
          y: sy,
          w: 600,
          h: TOP + H + 64,
        });
        if (screens < 500) boxes.push(screen(`sc${screens++}`, `z${z}s${s}`, zx + 192, sy + TOP));
      }
    }
    expect(boxes).toHaveLength(1160);
    const seen = { visits: 0 };
    const moved = reflow(boxes, { id: "sc0", h: 3000 }, seen);
    // The section below the grown one moved, with its screen, and its zone grew.
    expect(moved.get("z0s1")?.y).toBeGreaterThan(128 + 1600);
    expect(moved.get("sc1")?.y).toBeGreaterThan(128 + 1600 + TOP);
    expect(moved.has("z1")).toBe(false);
    expect(seen.visits).toBeLessThanOrEqual(4 * boxes.length);
  });
});

/** The page after a reflow: each box moved or grown put in its place. */
const applied = (boxes: readonly FlowBox[], moved: Map<string, { y: number; h: number }>) =>
  boxes.map((box) => ({ ...box, ...(moved.get(box.id) ?? {}) }));
/** A screen measured at `h`, then at `back`: the page after both drawings. */
function roundTrip(boxes: readonly FlowBox[], id: string, h: number, back: number) {
  const grown = applied(boxes, reflow(boxes, { id, h }));
  return applied(grown, reflow(grown, { id, h: back }));
}

describe("a screen measured shorter gives back what its growth pushed", () => {
  it("gives back a grid as it was: 3,480 px, then 844", () => {
    const boxes = grid();
    expect(roundTrip(boxes, "A", 3480, H)).toEqual(boxes);
  });

  it("gives back a zone and its sections as they were, a section below risen with what it holds", () => {
    const s3 = 128 + TOP + H + 64 + 128;
    const zoneH = s3 + TOP + H + 64 + L.zonePadding;
    const boxes: FlowBox[] = [
      { id: "Z", kind: "zone", parentId: null, x: 0, y: 0, w: 4000, h: zoneH },
      { id: "S1", kind: "section", parentId: "Z", x: 128, y: 128, w: 518, h: TOP + H + 64 },
      { id: "S2", kind: "section", parentId: "Z", x: 800, y: 128, w: 518, h: TOP + H + 64 },
      { id: "S3", kind: "section", parentId: "Z", x: 128, y: s3, w: 518, h: TOP + H + 64 },
      screen("A", "S1", 192, 128 + TOP),
      screen("B", "S3", 192, s3 + TOP),
      screen("R", null, 0, zoneH + L.zoneGap + L.nameBand),
    ];
    expect(roundTrip(boxes, "A", 3480, H)).toEqual(boxes);
  });

  it("gives back a row of mixed heights, top-aligned, none meeting what hangs over it", () => {
    const below = TOP + 1200 + L.rowGap + L.nameBand;
    const boxes = grid().map((box) => {
      if (box.id === "B") return { ...box, h: 1200 };
      if (box.id === "C" || box.id === "D") return { ...box, y: below };
      if (box.id === "S") return { ...box, h: below + H + L.sectionPadding };
      return box;
    });
    expect(roundTrip(boxes, "A", 3480, H)).toEqual(boxes);
    expect(roundTrip(boxes, "A", 1300, H)).toEqual(boxes);
  });

  it("never moves a box placed by hand off the gap, nor tightens a section drawn larger", () => {
    const boxes: FlowBox[] = [
      { id: "S", kind: "section", parentId: null, x: 0, y: 0, w: 2000, h: 9000 },
      screen("A", "S", 64, TOP, 3480),
      // One unit lower than the gap would put it.
      screen("B", "S", 64, TOP + 3480 + L.rowGap + L.nameBand + 1),
    ];
    expect([...reflow(boxes, { id: "A", h: H }).keys()]).toEqual(["A"]);
  });

  it("gives back to the gap alone the room a person left, which the growth used up", () => {
    const boxes: FlowBox[] = [screen("A", null, 0, 96), screen("B", null, 0, 1600)];
    const back = roundTrip(boxes, "A", 3480, H);
    // B was 500 below the gap; the push took that room, the shrink gives back the gap.
    expect(back.find((box) => box.id === "B")?.y).toBe(96 + H + L.rowGap + L.nameBand);
  });

  it("raises nothing at the page's root that rested on nothing", () => {
    const boxes: FlowBox[] = [screen("A", null, 0, 96, 3480), screen("U", null, 5000, 5000)];
    expect([...reflow(boxes, { id: "A", h: H }).keys()]).toEqual(["A"]);
  });

  it("gives back a board at the bench's size in work linear in its boxes", () => {
    const boxes: FlowBox[] = [];
    let screens = 0;
    for (let z = 0; z < 110; z++) {
      const zx = z * 1200;
      boxes.push({
        id: `z${z}`,
        kind: "zone",
        parentId: null,
        x: zx,
        y: 0,
        w: 1000,
        h: 128 + 4 * 1452 + TOP + H + 64 + 128,
      });
      for (let s = 0; s < 5; s++) {
        const sy = 128 + s * 1452;
        boxes.push({
          id: `z${z}s${s}`,
          kind: "section",
          parentId: `z${z}`,
          x: zx + 128,
          y: sy,
          w: 600,
          h: TOP + H + 64,
        });
        if (screens < 500) boxes.push(screen(`sc${screens++}`, `z${z}s${s}`, zx + 192, sy + TOP));
      }
    }
    const grown = applied(boxes, reflow(boxes, { id: "sc0", h: 3000 }));
    const seen = { visits: 0 };
    const back = applied(grown, reflow(grown, { id: "sc0", h: H }, seen));
    expect(back).toEqual(boxes);
    expect(seen.visits).toBeLessThanOrEqual(4 * boxes.length);
  });

  it("a screen placed in a new row while a neighbour of the row above was long comes back up when that neighbour shrinks", () => {
    // A section's first row of six: a planning 2,461 tall, a landing in the third column.
    const section: FlowBox = {
      id: "S",
      kind: "section",
      parentId: null,
      x: 0,
      y: 0,
      w: 4000,
      h: 0,
    };
    const row = [H, 2461, 3480, H, H, H].map((h, i) => screen(`r${i}`, "S", col(i), TOP, h));
    const fitted = (boxes: FlowBox[]) =>
      boxes.map((box) =>
        box.id === "S"
          ? {
              ...box,
              h:
                Math.max(...boxes.filter((b) => b.parentId === "S").map((b) => b.y + b.h)) +
                L.sectionPadding,
            }
          : box,
      );
    /** A screen placed as `putScreen` places it, its page re-laid around it as it lands. */
    const placed = (boxes: FlowBox[]) => {
      const holder = boxes.find((box) => box.id === "S") as FlowBox & { kind: "section" };
      const at = nextPlace(
        holder,
        boxes.filter((box) => box.parentId === "S"),
        [],
      );
      const withNew = [...boxes, screen("N", "S", at.x, at.y, 0)];
      return applied(withNew, reflow(withNew, { id: "N", h: H }));
    };
    const shrunk = (boxes: FlowBox[]) => applied(boxes, reflow(boxes, { id: "r2", h: H }));
    const start = fitted([section, ...row]);
    const sort = (boxes: FlowBox[]) => [...boxes].sort((a, b) => a.id.localeCompare(b.id));
    const placedThenShrunk = sort(shrunk(placed(start)));
    const shrunkThenPlaced = sort(placed(shrunk(start)));
    expect(placedThenShrunk).toEqual(shrunkThenPlaced);
    // Below the lowest of the row above: the planning.
    expect(placedThenShrunk.find((box) => box.id === "N")?.y).toBe(
      TOP + 2461 + L.rowGap + L.nameBand,
    );
  });
});

/** A section of `cols` columns and `rows` rows of phone screens, sized to its grid as the seed sizes it. */
function gridOf(cols: number, rows: number): FlowBox[] {
  const boxes: FlowBox[] = [
    {
      id: "S",
      kind: "section",
      parentId: null,
      x: 0,
      y: 0,
      w: col(cols),
      h: TOP + (rows - 1) * ROW + H + L.sectionPadding,
    },
  ];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) boxes.push(screen(`s${r}_${c}`, "S", col(c), TOP + r * ROW));
  return boxes;
}

/** Each row of the grid still a row, in order, its screens overlapping none. */
function expectRows(page: readonly FlowBox[], cols: number, rows: number) {
  const at = new Map(page.map((box) => [box.id, box]));
  let above = Number.NEGATIVE_INFINITY;
  for (let r = 0; r < rows; r++) {
    const row = Array.from({ length: cols }, (_, c) => at.get(`s${r}_${c}`) as FlowBox);
    const top = row[0]?.y as number;
    expect(row.map((box) => box.y)).toEqual(row.map(() => top));
    expect(top).toBeGreaterThan(above);
    above = top;
  }
  const screens = page.filter((box) => box.kind === "screen");
  const overlapping = screens.flatMap((a) =>
    screens.filter(
      (b) =>
        a.id < b.id && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h,
    ),
  );
  expect(overlapping).toEqual([]);
}

describe("a grid's rows, read before the pass", () => {
  it("a 2×3 grid grown at its top keeps its rows", () => {
    const boxes = gridOf(2, 3);
    const seen = { visits: 0 };
    const page = applied(boxes, reflow(boxes, { id: "s0_0", h: 2000 }, seen));
    expectRows(page, 2, 3);
    const growth = 2000 - H;
    const at = new Map(page.map((box) => [box.id, box]));
    expect(at.get("s1_1")?.y).toBe(TOP + ROW + growth);
    expect(at.get("s2_1")?.y).toBe(TOP + 2 * ROW + growth);
    expect(at.get("S")?.h).toBe((boxes[0]?.h as number) + growth);
  });

  it("a dense grid, 5×20, grown anywhere, keeps its rows, linear", () => {
    const boxes = gridOf(5, 20);
    for (const [r, c] of [
      [0, 0],
      [7, 3],
      [19, 4],
    ] as const) {
      const seen = { visits: 0 };
      const page = applied(boxes, reflow(boxes, { id: `s${r}_${c}`, h: 2000 }, seen));
      expectRows(page, 5, 20);
      const at = new Map(page.map((box) => [box.id, box]));
      for (let row = 0; row < 20; row++)
        expect(at.get(`s${row}_0`)?.y).toBe(TOP + row * ROW + (row > r ? 2000 - H : 0));
      expect(at.get("S")?.h).toBe((boxes[0]?.h as number) + 2000 - H);
      expect(seen.visits).toBeLessThanOrEqual(10 * boxes.length);
    }
  });

  it("costs no more per box at four times the rows, grown or shrunk: its work linear", () => {
    // What the pass counts in `seen.visits`; a read it does not count is left to review.
    const perBox = (rows: number) => {
      const boxes = gridOf(5, rows);
      const grow = { visits: 0 };
      const grown = applied(boxes, reflow(boxes, { id: "s0_0", h: 2000 }, grow));
      const shrink = { visits: 0 };
      reflow(grown, { id: "s0_0", h: H }, shrink);
      return { grow: grow.visits / boxes.length, shrink: shrink.visits / boxes.length };
    };
    const small = perBox(20);
    const large = perBox(80);
    expect(large.grow).toBeLessThanOrEqual(small.grow + 0.5);
    expect(large.shrink).toBeLessThanOrEqual(small.shrink + 0.5);
  });

  it("a grid with a full-width banner above each row keeps every box at its place plus the growth, linear", () => {
    const grid = gridOf(5, 20);
    const wide = col(4) + W - col(0);
    // Even rows a banner across all five columns, odd rows five screens.
    const boxes = grid.filter((box) => !/^s\d*[02468]_[1-4]$/.test(box.id));
    for (const box of boxes) if (/^s\d*[02468]_0$/.test(box.id)) box.w = wide;
    for (const [id, top] of [
      ["s1_2", TOP + ROW],
      ["s10_0", TOP + 10 * ROW],
    ] as const) {
      const seen = { visits: 0 };
      const moved = reflow(boxes, { id, h: 2000 }, seen);
      const page = applied(boxes, moved);
      for (const box of page.filter((one) => one.kind === "screen")) {
        const was = boxes.find((one) => one.id === box.id) as FlowBox;
        expect(box.y).toBe(was.y + (was.y > top ? 2000 - H : 0));
      }
      expect(page.find((one) => one.id === "S")?.h).toBe((boxes[0]?.h as number) + 2000 - H);
      expect(seen.visits).toBeLessThanOrEqual(10 * boxes.length);
      const back = applied(page, reflow(page, { id, h: H }));
      expect(back).toEqual(boxes);
    }
  });

  it("the shrink of that grid gives the page back identical, linear", () => {
    const boxes = gridOf(5, 20);
    for (const id of ["s0_0", "s7_3", "s19_4"]) {
      const grown = applied(boxes, reflow(boxes, { id, h: 2000 }));
      const seen = { visits: 0 };
      expect(applied(grown, reflow(grown, { id, h: H }, seen))).toEqual(boxes);
      expect(seen.visits).toBeLessThanOrEqual(10 * boxes.length);
    }
  });

  it("a screen dropped with its top on a row's first screen stays, its row and the rows below moved one pitch, whole", () => {
    const boxes = [...gridOf(2, 3), screen("D", "S", col(0), TOP, 0)];
    const moved = reflow(boxes, { id: "D", h: H });
    expect(moved.get("D")).toEqual({ y: TOP, h: H });
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 2; c++) expect(moved.get(`s${r}_${c}`)?.y).toBe(TOP + (r + 1) * ROW);
    expect(moved.get("S")?.h).toBe((boxes[0]?.h as number) + ROW);
  });

  it("a screen placed below a long neighbour's row comes back where it was placed when the neighbour shrinks then grows again", () => {
    const row = [H, 2000, H, H, H, H].map((h, i) => screen(`r${i}`, "S", col(i), TOP, h));
    const below = TOP + 2000 + L.rowGap + L.nameBand;
    const start: FlowBox[] = [
      { id: "S", kind: "section", parentId: null, x: 0, y: 0, w: col(6), h: below + H + 64 },
      ...row,
      screen("N", "S", col(0), below),
    ];
    const down = applied(start, reflow(start, { id: "r1", h: H }));
    expect(down.find((box) => box.id === "N")?.y).toBe(TOP + H + L.rowGap + L.nameBand);
    const up = applied(down, reflow(down, { id: "r1", h: 2000 }));
    expect(up).toEqual(start);
  });
});
