import { type Bounds, overlaps } from "../geometry/bounds";

/** Taller than a title and what is left about it, so that one is looked for in two rows at most. */
const ROW = 32;

export interface TitlePlace extends Bounds {
  readonly id: string;
}

/** The places the titles took in the view, so that none is written on another. */
export class TitlePlaces {
  readonly #rows = new Map<number, TitlePlace[]>();

  /** One already there that a place asked for would stand on. */
  inTheWay(place: Bounds): TitlePlace | null {
    for (const row of this.#rowsOf(place)) {
      const taken = row.find((one) => overlaps(one, place));
      if (taken) return taken;
    }
    return null;
  }

  take(place: TitlePlace): void {
    const last = Math.floor((place.y + place.h) / ROW);
    for (let at = Math.floor(place.y / ROW); at <= last; at++) {
      const row = this.#rows.get(at);
      if (row) row.push(place);
      else this.#rows.set(at, [place]);
    }
  }

  /** Whose title is at a point. */
  at({ x, y }: { readonly x: number; readonly y: number }): string | null {
    const row = this.#rows.get(Math.floor(y / ROW)) ?? [];
    const one = row.find((it) => x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + it.h);
    return one?.id ?? null;
  }

  *#rowsOf({ y, h }: Bounds): Iterable<TitlePlace[]> {
    const last = Math.floor((y + h) / ROW);
    for (let at = Math.floor(y / ROW); at <= last; at++) {
      const row = this.#rows.get(at);
      if (row) yield row;
    }
  }
}
