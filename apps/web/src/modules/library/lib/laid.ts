import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import type { CSSProperties } from "react";

/** The columns of the wall by its own width, narrowest first: `library.css` picks among them. */
export const WALLS = [
  { name: "s", columns: 2 },
  { name: "m", columns: 3 },
  { name: "l", columns: 4 },
  { name: "x", columns: 5 },
] as const;

type Sized = Pick<LibraryCardDTO, "width" | "height" | "device">;

/** Where a picture stands: its column, and what is above it, in widths of a column and in gaps. */
interface Place {
  readonly column: number;
  readonly above: number;
  readonly gaps: number;
}

/** Each picture whole, under the shortest column so far, so none ends far above its neighbours. */
export function laidIn(cards: readonly Sized[], count: number) {
  const columns = Array.from({ length: count }, () => ({ above: 0, gaps: 0 }));
  const places = cards.map(({ width, height }): Place => {
    let at = 0;
    for (const [index, column] of columns.entries())
      if (column.above < (columns[at]?.above ?? 0) - 1e-6) at = index;
    const column = columns[at] ?? { above: 0, gaps: 0 };
    const place = { column: at, ...column };
    column.above += height / width;
    column.gaps += 1;
    return place;
  });
  const tallest = columns.reduce((most, one) => (one.above > most.above ? one : most), {
    above: 0,
    gaps: 0,
  });
  return { places, tallest };
}

const short = (value: number) => Number(value.toFixed(4));

/**
 * The wall as the stylesheet reads it, for every width it may have: drawn by the server at its place,
 * and measured by nobody. A phone's screen fills its column as a page does, so no hole is left beside
 * it; phones alone take more columns.
 */
export function wallOf(cards: readonly Sized[]): { wall: CSSProperties; places: CSSProperties[] } {
  const isHeld = cards.length > 0 && cards.every(({ device }) => device === "phone");
  const wall: Record<string, number> = {};
  const places = cards.map(
    ({ width, height }): Record<string, number> => ({ "--tall": short(height / width) }),
  );
  for (const { name, columns } of WALLS) {
    const count = isHeld && columns > 2 ? Math.round(columns * 1.5) : columns;
    const laid = laidIn(cards, count);
    wall[`--${name}n`] = count;
    wall[`--${name}r`] = short(laid.tallest.above);
    wall[`--${name}k`] = Math.max(0, laid.tallest.gaps - 1);
    for (const [index, place] of laid.places.entries())
      Object.assign(places[index] ?? {}, {
        [`--${name}c`]: place.column,
        [`--${name}r`]: short(place.above),
        [`--${name}k`]: place.gaps,
      });
  }
  return { wall: wall as CSSProperties, places: places as CSSProperties[] };
}
