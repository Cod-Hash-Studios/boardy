export interface LiveTuning {
  /** A screen this wide on screen, in px, goes live. */
  livePx: number;
  /** Under this width a screen has nothing around it: no mark, no size, no control. */
  markPx: number;
  /** Time after the last move before the view counts as settled, in ms. */
  settleMs: number;
  /**
   * How long after its last turn a wheel is still under way: no browser says when one ends, and
   * fingers that rest on a trackpad go on with theirs.
   */
  rollMs: number;
  /** A view moving faster than this, in px/s, lays no iframe. */
  fast: number;
  /** A view moving slower than this, in px/s, lays one iframe a frame as it goes. */
  glide: number;
  /** The pages kept at once, hidden or shown. */
  max: number;
  /** Margins around the view, in views: where an iframe is laid, where it is kept, where a mark is kept. */
  pre: number;
  keep: number;
  scan: number;
  burst: number;
}

/**
 * What the kept pages may weigh, in megabytes, and what one may weigh: its owner gives a board up
 * to 1.5 GB. A page alone weighs 7 to 17 MB (Chromium with nothing added, 13 and 25/12/2026), but a
 * person's browser adds its extensions to each frame: 30 empty pages weighed 870 MB in the owner's
 * Chrome, and more as others took their place. 45 holds the bound there, some 33 pages, more than a
 * window shows live at once. Not read from `navigator.deviceMemory`, which Brave answers at random
 * below the real figure.
 */
const KEPT_MB = 1500;
const KEPT_PAGE_MB = 45;

export const LIVE_TUNING: LiveTuning = {
  livePx: 200,
  markPx: 70,
  settleMs: 70,
  rollMs: 3000,
  fast: 9000,
  glide: 1400,
  max: Math.floor(KEPT_MB / KEPT_PAGE_MB),
  pre: 0.3,
  keep: 0.55,
  scan: 0.7,
  burst: 4,
};
