/**
 * What the API takes of a board, written again: this package knows nothing of it, and it refuses a
 * whole batch for one item past a limit. Each equals the API's own.
 */
export const LIMITS = {
  /** The levels of sections under a zone. */
  depth: 4,
  /** The groups an item is in. */
  groups: 8,
  /** The points of a line drawn freehand, the tip among them. */
  strokePoints: 1000,
  arrowPoints: 100,
  /** A line's widths past the thin one, in its units. */
  lineWidths: [2, 4],
  /** A line's units past the board's own. */
  lineUnits: [2, 4, 8, 16, 32, 64],
  /** A screen's shortest side and its longest. */
  screenMin: 40,
  screenMax: 16_000,
} as const;
