import { type Point, tenths } from "../geometry/bounds";
import { Geometry } from "../geometry/geometry";
import type { Stroke } from "../model/board-item";
import { LIMITS } from "../model/limits";
import { curveTo, pressuresBySpeed } from "./ink";

/** Between two points kept, in milliseconds of a hand that moves; doubled when they are too many. */
const STEP = 16;
/** How far behind the hand the line runs to lose its trembling, in milliseconds. */
const SMOOTH = 12;
/** A hand at rest has no time: a longer wait than this counts as this. */
const LONGEST = 32;
/** In CSS pixels: a hand that moved less has not, and a thinned line leaves the drawn one no further. */
const STILL = 0.5;
/** The pressure of what cannot tell it. */
const UNTOLD = 0.5;
/** How far the pressure of a thinned line may be from the drawn one's, of the whole of it. */
const FAINT = 0.04;

/**
 * The points of a line drawn by hand, from where it begins: its trembling smoothed, one kept at each
 * `STEP`, then the tip, where the hand is. One kept stays as it is until the line ends. With each
 * goes how hard the hand pressed there, its speed telling it where nothing else does.
 */
export class Trail {
  readonly #start: Point;
  readonly #line: Pick<Stroke, "width" | "unit">;
  #kept: Point[] = [{ x: 0, y: 0 }];
  #pressed: number[];
  #step = STEP;
  /** Time as the moving hand spends it: now, and when the next point is due. */
  #clock = 0;
  #due = STEP;
  /** When the hand was last heard. */
  #time: number;
  #hand: Point = { x: 0, y: 0 };
  #hard: number;
  /** The same two, smoothed. */
  #at: Point = { x: 0, y: 0 };
  #soft: number;
  /** Whether the pressure is a hand's: with none told, it is the same all along. */
  #isTold = false;

  constructor(
    start: Point,
    time: number,
    line: Pick<Stroke, "width" | "unit"> = {},
    pressure = UNTOLD,
  ) {
    this.#start = start;
    this.#line = line;
    this.#time = time;
    this.#hard = pressure;
    this.#soft = pressure;
    this.#pressed = [hundredths(pressure)];
    this.#isTold = pressure !== UNTOLD;
  }

  get points(): Point[] {
    return [...this.#kept, tenths(this.#hand)];
  }

  /** One for each point. */
  get pressures(): number[] {
    if (this.#isTold) return [...this.#pressed, hundredths(this.#hard)];
    return pressuresBySpeed({ ...this.#line, points: this.points }).map(hundredths);
  }

  add(board: Point, time: number, zoom: number, pressure = UNTOLD): void {
    const hand = { x: board.x - this.#start.x, y: board.y - this.#start.y };
    // A key, or the board scrolled under the hand, tells of it again at the same time.
    const passed = Math.min(LONGEST, Math.max(1, time - this.#time));
    this.#time = Math.max(time, this.#time);
    if (Math.hypot(hand.x - this.#hand.x, hand.y - this.#hand.y) * zoom < STILL) return;
    this.#hand = hand;
    this.#hard = pressure;
    this.#isTold ||= pressure !== UNTOLD;
    const part = 1 - Math.exp(-passed / SMOOTH);
    const to = between(this.#at, hand, part);
    const soft = this.#soft + (pressure - this.#soft) * part;
    while (this.#due <= this.#clock + passed) {
      const reached = (this.#due - this.#clock) / passed;
      this.#kept.push(tenths(between(this.#at, to, reached)));
      this.#pressed.push(hundredths(this.#soft + (soft - this.#soft) * reached));
      this.#due += this.#step;
      if (this.#kept.length === LIMITS.strokePoints - 1) this.#halve();
    }
    this.#clock += passed;
    this.#at = to;
    this.#soft = soft;
  }

  /**
   * The line once ended: as few points as show the same one at this zoom. How hard each was pressed
   * stays: told by fewer points for the same time, the hand would be faster and the line thinner.
   */
  ended(zoom: number): Required<Pick<Stroke, "points" | "pressures">> {
    const { points, pressures } = this;
    let kept = 1;
    for (let step = 2; step < points.length; step *= 2) {
      const isSame =
        follows(every(points, step), points, step, STILL / zoom) && isEven(pressures, step);
      if (!isSame) break;
      kept = step;
    }
    return { points: every(points, kept), pressures: every(pressures, kept) };
  }

  /** One less than the most is odd: the last one kept stays the last. */
  #halve(): void {
    this.#kept = every(this.#kept, 2);
    this.#pressed = every(this.#pressed, 2);
    this.#due += this.#step;
    this.#step *= 2;
  }
}

/** Every so many, and the last. */
function every<T>(all: readonly T[], step: number): T[] {
  return all.filter((_, at) => at % step === 0 || at === all.length - 1);
}

/** Whether a pressure in `step` tells all those between, going evenly from one to the next. */
function isEven(pressed: readonly number[], step: number): boolean {
  return pressed.every((pressure, at) => {
    const from = at - (at % step);
    const to = Math.min(from + step, pressed.length - 1);
    const [was = pressure, next = pressure] = [pressed[from], pressed[to]];
    const between = from === to ? was : was + ((next - was) * (at - from)) / (to - from);
    return Math.abs(pressure - between) <= FAINT;
  });
}

/** Whether the line through one point in `step` goes by all the others. */
function follows(fewer: readonly Point[], points: readonly Point[], step: number, slack: number) {
  return fewer.every((_, at) => {
    const from = fewer[at - 1];
    if (!from) return true;
    const side = Geometry.line([from, ...curveTo(fewer, at, slack / 5)]);
    const left = points.slice((at - 1) * step + 1, at * step);
    return left.every((point) => side.distanceTo(point) <= slack);
  });
}

function between(from: Point, to: Point, part: number): Point {
  return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
}

const hundredths = (pressure: number) => Math.round(pressure * 100) / 100;
