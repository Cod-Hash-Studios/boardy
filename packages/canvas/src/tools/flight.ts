import type { Camera } from "../render/camera";

/** A way from a view to another, by the share of its time gone by. */
export interface Flight {
  readonly ms: number;
  /** The view at that share, from 0 where it leaves to 1, the very one it goes to. */
  at(share: number): Camera;
}

/** How much a flight steps back to go far: van Wijk and Nuij found 1.4 what most people like. */
const RISE = 1.4;
const SHORTEST_MS = 900;
const LONGEST_MS = 1400;
/** What a flight lasts before it goes anywhere, then for each time `e` of its length. */
const BASE_MS = 750;
const PACE_MS = 200;

/**
 * The speed along the way: a soft start, its momentum before the middle, then a long landing.
 * The share gone and what is left of it pull against each other, the second for longer.
 */
function eased(share: number): number {
  const gone = share ** 2.4;
  return gone / (gone + (1 - share) ** 3.2);
}

/**
 * The way that looks shortest from `from` to `to`, moved and zoomed as one (van Wijk and Nuij,
 * "Smooth and efficient zooming and panning", 2003): it steps back to go far, and comes near as it
 * lands. It holds no clock: whoever plays it asks where it is, and stops asking to leave it there.
 */
export function flightTo(
  from: Camera,
  to: Camera,
  { width, height }: { readonly width: number; readonly height: number },
): Flight {
  // What is told of a view: the board's point in its middle, and how much of the board it is wide.
  const centre = ({ x, y, zoom }: Camera) => ({
    x: x + width / 2 / zoom,
    y: y + height / 2 / zoom,
  });
  const [a, b] = [centre(from), centre(to)];
  const wide = Math.max(1, width);
  const [w0, w1] = [wide / from.zoom, wide / to.zoom];
  const far = Math.hypot(b.x - a.x, b.y - a.y);
  const square = RISE * RISE;
  // Nothing of a pixel to go: it zooms where it is.
  const isStill = far * Math.max(from.zoom, to.zoom) < 1;
  const lean = (w: number, side: 1 | -1) =>
    -Math.asinh((w1 * w1 - w0 * w0 + side * square * square * far * far) / (2 * w * square * far));
  const [r0, r1] = isStill ? [0, Math.log(w1 / w0)] : [lean(w0, 1), lean(w1, -1)];
  const length = (r1 - r0) / RISE;
  const ms = Math.min(LONGEST_MS, Math.max(SHORTEST_MS, BASE_MS + PACE_MS * Math.abs(length)));
  const on = (share: number): Camera => {
    const r = r0 + (r1 - r0) * eased(share);
    const w = isStill ? w0 * Math.exp(r) : (w0 * Math.cosh(r0)) / Math.cosh(r);
    // `sinh(r - r0) / cosh(r)`: the difference it is written as loses its figures on a short way.
    const gone = isStill
      ? eased(share)
      : ((w0 / square) * (Math.sinh(r - r0) / Math.cosh(r))) / far;
    const zoom = wide / w;
    return {
      x: a.x + (b.x - a.x) * gone - width / 2 / zoom,
      y: a.y + (b.y - a.y) * gone - height / 2 / zoom,
      zoom,
    };
  };
  return { ms, at: (share) => (share >= 1 ? to : on(Math.max(0, share))) };
}
