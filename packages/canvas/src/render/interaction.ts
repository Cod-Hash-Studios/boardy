import type { Bounds, Point } from "../geometry/bounds";
import type { Geometry } from "../geometry/geometry";

/** The box about what is selected, and how it may be resized by hand. */
export interface SelectionBox {
  readonly box: Bounds;
  /** In radians, clockwise, about the box's middle. */
  readonly angle: number;
  /** A handle on each corner: none on what is locked, nor on a text alone, whose size is its words'. */
  readonly resizes: boolean;
}

export interface Guide {
  readonly from: Point;
  readonly to: Point;
}

/** What this person's hand is at, drawn over the board. */
export interface Interaction {
  readonly hovered: Geometry | null;
  readonly selected: readonly Geometry[];
  readonly selection: SelectionBox | null;
  readonly marquee: Bounds | null;
  readonly guides: readonly Guide[];
}

export const AT_REST: Interaction = {
  hovered: null,
  selected: [],
  selection: null,
  marquee: null,
  guides: [],
};

/** Someone else on the page: where they point, and what they hold. */
export interface Peer {
  readonly id: string;
  readonly name: string;
  /** `0xRRGGBB`. */
  readonly color: number;
  readonly cursor: Point | null;
  readonly selected: readonly Geometry[];
}
