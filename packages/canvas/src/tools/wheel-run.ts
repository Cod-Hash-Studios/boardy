import type { Point } from "../geometry/bounds";
import { type Camera, zoomAt } from "../render/camera";

/** How long a turn takes to go two thirds of its way, in milliseconds. */
const PACE = 45;
/** The step taken as a turn is told, a frame at 60 a second: it answers in the frame it comes in. */
const FIRST = 16;
/** Nearer its end than this, in CSS pixels or in the zoom's logarithm, it is there. */
const NEAR_PX = 0.5;
const NEAR_GROWTH = 0.001;

/** How far a wheel goes: the board moved, in CSS pixels, and the logarithm of what the zoom is times. */
export interface Turn {
  readonly x: number;
  readonly y: number;
  readonly grows: number;
}

const NONE: Turn = { x: 0, y: 0, grows: 0 };

/** Goes in a few frames where the notch of a mouse's wheel would jump at once. */
export class WheelRun {
  #left = NONE;
  /** What stays in place as the view zooms. */
  #at: Point = { x: 0, y: 0 };

  /**
   * A turn of the wheel, whole at once unless it `glides`; one told while another still goes on joins
   * it, so nothing of either is lost. Answers the view it leads to now.
   */
  add(turn: Turn, at: Point, camera: Camera, glides: boolean): Camera {
    const isRunning = this.#left !== NONE;
    const { x, y, grows } = this.#left;
    this.#left = { x: x + turn.x, y: y + turn.y, grows: grows + turn.grows };
    this.#at = at;
    return this.step(glides || isRunning ? FIRST : Number.POSITIVE_INFINITY, camera) ?? camera;
  }

  /** The view this many milliseconds later, `null` once it is where it goes. */
  step(passed: number, camera: Camera): Camera | null {
    const { x, y, grows } = this.#left;
    if (this.#left === NONE) return null;
    const isNear = Math.hypot(x, y) < NEAR_PX && Math.abs(grows) < NEAR_GROWTH;
    const share = isNear ? 1 : 1 - Math.exp(-passed / PACE);
    const rest = 1 - share;
    this.#left = rest === 0 ? NONE : { x: x * rest, y: y * rest, grows: grows * rest };
    const zoomed = grows ? zoomAt(camera, this.#at, camera.zoom * Math.exp(grows * share)) : camera;
    const { zoom } = zoomed;
    return { zoom, x: zoomed.x + (x * share) / zoom, y: zoomed.y + (y * share) / zoom };
  }

  stop(): void {
    this.#left = NONE;
  }
}
