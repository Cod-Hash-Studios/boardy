import { type Camera, toBoard } from "@app/canvas/render/camera";

/** What of the page shows: the camera at its top left corner, and its size in CSS pixels. */
export interface LiveView extends Camera {
  readonly width: number;
  readonly height: number;
}

/** How the view moves: where it was last drawn, how fast it goes, and when it comes to rest. */
export class ViewMotion {
  /** The view as last drawn. */
  #x = Number.NaN;
  #y = Number.NaN;
  #zoom = 0;
  /** The view drawn before that one, and the time between the two. */
  #before: Camera = { x: 0, y: 0, zoom: 1 };
  #stepMs = 1;
  #lastMove = 0;
  #speed = 0;
  #zooming = false;
  #isHeld = false;
  /** When the view last moved, in `performance.now()` time. */
  #movedAt = 0;
  #settle: ReturnType<typeof setTimeout> | undefined;
  readonly #settleMs: number;
  readonly #settled: () => void;

  /** `settled`: no move for `settleMs`, a hand at something on the board or not. */
  constructor(settleMs: number, settled: () => void) {
    this.#settleMs = settleMs;
    this.#settled = settled;
  }

  get camera(): Camera {
    return { x: this.#x, y: this.#y, zoom: this.#zoom };
  }

  get zoom(): number {
    return this.#zoom;
  }

  /** In px/s, on screen. */
  get speed(): number {
    return this.#speed;
  }

  /**
   * The point of the board that stands under a point of the layer `ms` from now, at the pace of the
   * last move. A zoom about that point leaves it where it is, however fast the view's corner goes.
   */
  aheadOf(at: { x: number; y: number }, ms: number): { x: number; y: number } {
    const on = toBoard(this.camera, at);
    if (this.#speed === 0) return on;
    const was = toBoard(this.#before, at);
    const steps = ms / this.#stepMs;
    return { x: on.x + (on.x - was.x) * steps, y: on.y + (on.y - was.y) * steps };
  }

  get isMoving(): boolean {
    return this.#lastMove > 0;
  }

  get isZooming(): boolean {
    return this.#zooming;
  }

  get isHeld(): boolean {
    return this.#isHeld;
  }

  get movedAt(): number {
    return this.#movedAt;
  }

  get isResting(): boolean {
    return this.#speed === 0 && !this.#zooming && !this.#isHeld;
  }

  /** A hand is at something on the board, or lets go. */
  hold(isHeld: boolean): void {
    this.#isHeld = isHeld;
    if (isHeld) return;
    this.#movedAt = performance.now();
    this.arm();
  }

  isAt({ x, y, zoom }: Camera): boolean {
    return x === this.#x && y === this.#y && zoom === this.#zoom;
  }

  /** The view drawn elsewhere: whether it was moving already, is zoomed, and starts a zoom. */
  move(
    { x, y, zoom }: Camera,
    now: number,
  ): { wasMoving: boolean; isZoomed: boolean; startsZoom: boolean } {
    const wasMoving = this.isMoving;
    this.#before = this.camera;
    this.#stepMs = Math.max(4, now - this.#lastMove);
    this.#speed = this.#lastMove
      ? ((Math.hypot(x - this.#x, y - this.#y) * zoom) / this.#stepMs) * 1000 || 0
      : 0;
    const isZoomed = zoom !== this.#zoom;
    const startsZoom = isZoomed && this.#zoom !== 0 && !this.#zooming;
    if (startsZoom) this.#zooming = true;
    this.#x = x;
    this.#y = y;
    this.#zoom = zoom;
    this.#lastMove = now;
    this.#movedAt = now;
    return { wasMoving, isZoomed, startsZoom };
  }

  /** Counts the time to rest from now. */
  arm(): void {
    clearTimeout(this.#settle);
    this.#settle = setTimeout(() => {
      this.#speed = 0;
      this.#lastMove = 0;
      this.#zooming = false;
      this.#settled();
    }, this.#settleMs);
  }

  dispose(): void {
    clearTimeout(this.#settle);
  }
}
