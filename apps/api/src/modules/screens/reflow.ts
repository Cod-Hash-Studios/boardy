import { BOARD_LAYOUT } from "@app/types/modules/boards/layout";

/** A zone, a section or a screen of a page, as the reflow reads it; an object only follows what holds it. */
export interface FlowBox {
  id: string;
  kind: "zone" | "section" | "screen" | "object";
  parentId: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

const L = BOARD_LAYOUT;

const KINDS = ["zone", "section", "screen"] as const;
type Kind = (typeof KINDS)[number];
const kindOf = (box: FlowBox): Kind => (box.kind === "object" ? "screen" : box.kind);

/** The room `BOARD_LAYOUT` keeps between a box of kind `above` and `below` under it. */
function gapBetween(above: Kind, below: FlowBox["kind"]): number {
  const kinds = [above, below];
  const base = kinds.includes("zone")
    ? L.zoneGap
    : kinds.includes("section")
      ? L.sectionGap
      : L.rowGap;
  return base + (below === "screen" ? L.nameBand : 0);
}

const padding = (holder: FlowBox) => (holder.kind === "zone" ? L.zonePadding : L.sectionPadding);

/** Within half a unit, as a top placed at a gap is read. */
const near = (a: number, b: number) => Math.abs(a - b) < 0.5;

/**
 * The page re-laid around one box whose height became `grown.h`. A level (the boxes one holder holds) is walked once, top-down, by its rows: the boxes
 * sharing a top in the positions read before the pass, so a row moved onto another row's top stays
 * its own row. Grown (a screen measured taller, or one just placed, grown from nothing): each row
 * at or below the grown box's top moves down, whole and once, by the largest need among its boxes:
 * the layout's gap under what moved over it, or under the row it was placed below. What a moved
 * box holds moves with it; its holder grows to hold it, and the same runs at the holder's level, up
 * to the page. Shrunk: a row that rested at the gap on what rose, or below a row that rose, rises
 * whole, once, by its smallest rise, bounded by what hangs over it; a holder that fitted its content
 * tightens, level by level. A box placed anywhere else stays. An object takes no room in a row: it
 * moves by as much as the zone or section holding it, and stays when nothing does. Answers each box
 * moved or resized, by its id, the one given among them.
 */
export function reflow(
  boxes: readonly FlowBox[],
  grown: { id: string; h: number },
  /** The boxes and spans read, counted for a test that bounds the work. */
  seen: { visits: number } = { visits: 0 },
): Map<string, { y: number; h: number }> {
  const flow = boxes.filter((box) => box.kind !== "object").map((box) => ({ ...box }));
  const byId = new Map(flow.map((box) => [box.id, box]));
  const start = byId.get(grown.id);
  if (!start || grown.h === start.h) return new Map();
  const growing = grown.h > start.h;
  // Who holds whom never changes during a reflow: indexed once.
  const index = new Map<string | null, FlowBox[]>();
  for (const box of flow) {
    seen.visits++;
    const held = index.get(box.parentId);
    if (held) held.push(box);
    else index.set(box.parentId, [box]);
  }
  const childrenOf = (id: string | null): readonly FlowBox[] => {
    const held = index.get(id) ?? [];
    seen.visits += held.length;
    return held;
  };
  const shift = (box: FlowBox, dy: number) => {
    box.y += dy;
    for (const child of childrenOf(box.id)) shift(child, dy);
  };
  /** Where a box with nothing over it in its holder may rise to: its holder's first row. */
  const firstRow = (one: FlowBox): number => {
    const holder = one.parentId ? byId.get(one.parentId) : undefined;
    if (!holder) return Number.NEGATIVE_INFINITY;
    const band = one.kind === "screen" ? L.nameBand : 0;
    return holder.y + (holder.kind === "zone" ? L.zonePadding : L.titleBand) + band;
  };

  /**
   * One level re-laid around `moved`, already at its new height, whose bottom was `oldBottom`. Its
   * siblings are still where the pass read them: a level moves only its own boxes and what they hold.
   */
  const relay = (moved: FlowBox, oldBottom: number) => {
    const level = childrenOf(moved.parentId);
    // The level cut by x into spans, each keeping, per kind, the largest bottom over it.
    const edges = [...new Set(level.flatMap((one) => [one.x, one.x + one.w]))].sort(
      (a, b) => a - b,
    );
    const edgeAt = new Map(edges.map((edge, i) => [edge, i]));
    const spans = edges.length * KINDS.length;
    const now = new Float64Array(spans).fill(Number.NEGATIVE_INFINITY);
    const was = new Float64Array(spans).fill(Number.NEGATIVE_INFINITY);
    const each = (one: FlowBox, read: (slot: number, kind: Kind) => void) => {
      const last = edgeAt.get(one.x + one.w) ?? 0;
      for (let span = edgeAt.get(one.x) ?? 0; span < last; span++) {
        seen.visits++;
        for (let k = 0; k < KINDS.length; k++) read(span * KINDS.length + k, KINDS[k] as Kind);
      }
    };
    const keep = (into: Float64Array, one: FlowBox, bottom: number) =>
      each(one, (slot, kind) => {
        if (kind === kindOf(one) && bottom > (into[slot] as number)) into[slot] = bottom;
      });
    /** The largest of each `over` bottom plus the gap under it, across `one`. */
    const under = (from: Float64Array, one: FlowBox) => {
      let most = Number.NEGATIVE_INFINITY;
      each(one, (slot, kind) => {
        most = Math.max(most, (from[slot] as number) + gapBetween(kind, one.kind));
      });
      return most;
    };
    // The rows that moved, by the top a row placed below them at the gap has: where it goes now.
    const below = new Map<number, { top: number; kind: FlowBox["kind"]; to: number }[]>();
    const rowMoved = (row: readonly FlowBox[], before: number, after: number) => {
      for (const kind of new Set(row.map(kindOf)))
        for (const next of KINDS) {
          const gap = gapBetween(kind, next);
          const top = before + gap;
          const at = below.get(Math.round(top)) ?? [];
          at.push({ top, kind: next, to: after + gap });
          below.set(Math.round(top), at);
        }
    };
    /** Where the row a box was placed below now puts it, if it was placed below one that moved. */
    const placedBelow = (one: FlowBox): number | undefined => {
      let to: number | undefined;
      for (const key of [Math.round(one.y) - 1, Math.round(one.y), Math.round(one.y) + 1])
        for (const entry of below.get(key) ?? []) {
          seen.visits++;
          if (entry.kind === one.kind && near(entry.top, one.y))
            to = Math.max(to ?? entry.to, entry.to);
        }
      return to;
    };
    // Rows: the boxes sharing a top as the pass read them, top-down.
    const rows = new Map<number, FlowBox[]>();
    for (const one of level) {
      const row = rows.get(one.y);
      if (row) row.push(one);
      else rows.set(one.y, [one]);
    }
    const tops = [...rows.keys()].sort((a, b) => a - b);
    const top = moved.y;
    const ownRow = rows.get(top) ?? [moved];
    const bottomOf = (row: readonly FlowBox[]) => Math.max(...row.map((one) => one.y + one.h));
    const rowBefore = Math.max(
      oldBottom,
      ...ownRow.filter((one) => one !== moved).map((one) => one.y + one.h),
    );
    if (growing) {
      keep(now, moved, moved.y + moved.h);
      rowMoved(ownRow, rowBefore, bottomOf(ownRow));
      for (const y of tops) {
        if (y < top) continue;
        const row = (rows.get(y) ?? []).filter((one) => one !== moved);
        let need = Number.NEGATIVE_INFINITY;
        for (const one of row) {
          need = Math.max(need, under(now, one) - one.y, (placedBelow(one) ?? -Infinity) - one.y);
        }
        if (!(need > 0)) continue;
        const before = bottomOf(row);
        for (const one of row) {
          shift(one, need);
          keep(now, one, one.y + one.h);
        }
        rowMoved(row, before, before + need);
      }
      return;
    }
    for (const y of tops) {
      const row = rows.get(y) ?? [];
      if (y === top) {
        keep(was, moved, oldBottom);
        rowMoved(row, rowBefore, bottomOf(row));
      } else if (y > top) {
        // It rests on what rose at the gap, across it, or on a row that rose, at any x.
        let rests = false;
        let floorOfRow = Number.NEGATIVE_INFINITY;
        for (const one of row) {
          const to = placedBelow(one);
          if (to !== undefined) {
            rests = true;
            floorOfRow = Math.max(floorOfRow, to);
          } else if (near(under(was, one), one.y)) rests = true;
        }
        if (rests) {
          let dy = Number.POSITIVE_INFINITY;
          for (const one of row)
            dy = Math.min(dy, one.y - Math.max(firstRow(one), floorOfRow, under(now, one)));
          if (dy > 0 && Number.isFinite(dy)) {
            const before = bottomOf(row);
            for (const one of row) {
              keep(was, one, one.y + one.h);
              shift(one, -dy);
            }
            rowMoved(row, before, before - dy);
          }
        }
      }
      for (const one of row) keep(now, one, one.y + one.h);
    }
  };

  const contentOf = (holder: FlowBox) =>
    Math.max(...childrenOf(holder.id).map((one) => one.y + one.h));
  let box: FlowBox | undefined = start;
  let oldBottom = start.y + start.h;
  let height = grown.h;
  while (box) {
    const holder: FlowBox | undefined = box.parentId ? byId.get(box.parentId) : undefined;
    // Whether the holder fitted its content before this level moved: only then does it tighten.
    const fitted =
      !growing &&
      holder !== undefined &&
      near(holder.y + holder.h, contentOf(holder) + padding(holder));
    box.h = height;
    relay(box, oldBottom);
    if (!holder) break;
    const needed = contentOf(holder) + padding(holder) - holder.y;
    if (growing ? needed <= holder.h : !fitted || needed >= holder.h) break;
    oldBottom = holder.y + holder.h;
    height = needed;
    box = holder;
  }
  const before = new Map(boxes.map((one) => [one.id, one]));
  const changed = new Map<string, { y: number; h: number }>();
  for (const one of flow) {
    const was = before.get(one.id);
    if (was && (was.y !== one.y || was.h !== one.h)) changed.set(one.id, { y: one.y, h: one.h });
  }
  for (const one of boxes) {
    if (one.kind !== "object" || !one.parentId) continue;
    const dy = (byId.get(one.parentId)?.y ?? 0) - (before.get(one.parentId)?.y ?? 0);
    if (dy !== 0) changed.set(one.id, { y: one.y + dy, h: one.h });
  }
  return changed;
}
