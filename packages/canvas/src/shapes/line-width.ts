import type { BoardItem, Lined } from "../model/board-item";
import { LIMITS } from "../model/limits";

const [BOLD, EXTRA_BOLD] = LIMITS.lineWidths;
const LARGEST = Math.max(...LIMITS.lineUnits);

/** A width as the page keeps it. */
type Width = Pick<Lined, "width" | "unit">;
/** One a person chose, a thin one said. */
export interface ChosenWidth {
  readonly width?: number;
  readonly unit?: number;
}

/** How wide a line is, or a shape's outline, in board pixels. */
export function thicknessOf({ width = 1, unit = 1 }: ChosenWidth): number {
  return width * unit;
}

/** Half the width of an item's line, 0 for one without: a pencil is drawn wider (`inkOf`). */
export function halfWidthOf(item: BoardItem): number {
  const lined = item.typeName === "object" && item.kind !== "note" && item.kind !== "image";
  return lined ? thicknessOf(item) / 2 : 0;
}

/** A width in board pixels as the page says it: so many times a unit, and nothing for a thin one. */
export function widthOf(thickness: number): Width {
  if (thickness <= 1) return {};
  if (thickness === BOLD || thickness === EXTRA_BOLD) return { width: thickness };
  const unit = LIMITS.lineUnits.find((one) => one * BOLD >= thickness);
  return unit ? { width: BOLD, unit } : { width: EXTRA_BOLD, unit: LIMITS.lineUnits.at(-1) };
}

/** The look of what is drawn at this zoom: the one chosen, and a width that suits, if it has none. */
export function drawnAt<Look extends ChosenWidth>(zoom: number, { width, unit, ...look }: Look) {
  const isChosen = width !== undefined || unit !== undefined;
  return { ...look, ...(isChosen ? widthOf(thicknessOf({ width, unit })) : widthAt(zoom)) };
}

/** The page's width nearest `pixels` on screen at a zoom: 1, 2, 4 and so on, up to `most`. */
const nearest = (pixels: number, zoom: number, most: number) =>
  Math.min(most, 2 ** Math.max(0, Math.round(Math.log2(pixels / zoom))));

/**
 * A thin line's width at a zoom, in board pixels: about a pixel on screen there. A bold one is
 * twice it, an extra bold one four times.
 */
export function thinAt(zoom: number): number {
  return nearest(1, zoom, LARGEST);
}

/** Which of the three weights a width reads as at a zoom: thin (1), bold (2) or extra bold (4). */
export function weightAt(width: number, zoom: number): 1 | typeof BOLD | typeof EXTRA_BOLD {
  const times = width / thinAt(zoom);
  return times <= 1 ? 1 : times <= BOLD ? BOLD : EXTRA_BOLD;
}

/**
 * The width a line takes where it is drawn when none was chosen (BRD-40), so that one drawn with the
 * board far out and one drawn close both come out about 2 pixels wide there. It is the board's from
 * then on.
 */
export function widthAt(zoom: number): Width {
  return widthOf(nearest(2, zoom, EXTRA_BOLD * LARGEST));
}
