import { charactersOf } from "./writing";

/** Room is counted in steps of this many pixels, so a zoom does not measure a name at each frame. */
const STEP = 8;

export interface Fitted {
  readonly text: string;
  readonly width: number;
}

/** A name cut to the room above its box, measured once, then once per step of room. */
export class TitleCut {
  readonly name: string;
  readonly #measure: (text: string) => number;
  #full: Fitted | null = null;
  #room = -1;
  #cut: Fitted = { text: "", width: 0 };

  constructor(name: string, measure: (text: string) => number) {
    this.name = name;
    this.#measure = measure;
  }

  /** The name, or its beginning and an ellipsis, never wider than `room`. */
  fit(room: number): Fitted {
    this.#full ??= this.#measured(this.name);
    if (this.#full.width <= room) return this.#full;
    const step = Math.floor(room / STEP) * STEP;
    if (this.#room !== step) {
      this.#room = step;
      this.#cut = this.#measured(this.#shorten(step));
    }
    return this.#cut;
  }

  #measured(text: string): Fitted {
    return { text, width: this.#measure(text) };
  }

  #shorten(room: number): string {
    const letters = charactersOf(this.name);
    let kept = 0;
    let past = letters.length;
    while (past - kept > 1) {
      const middle = (kept + past) >> 1;
      if (this.#measure(`${letters.slice(0, middle).join("")}…`) <= room) kept = middle;
      else past = middle;
    }
    return kept === 0 ? "" : `${letters.slice(0, kept).join("").trimEnd()}…`;
  }
}
