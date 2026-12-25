import type { Bounds, Point } from "../geometry/bounds";
import type { BoardRecord } from "./diff";
import type { LIMITS } from "./limits";

/**
 * What a board holds, as the page stores it. A drawn object's fields lie flat on its record, not
 * under one `object`: two people who change two of them keep both, and each is undone alone.
 */
interface Item extends BoardRecord, Bounds {
  /** The section that holds it; `null` on the page itself. */
  readonly parentId: string | null;
  /** The groups it is in, the innermost first. */
  readonly group?: readonly string[];
  readonly locked?: true;
  /** Drawn over the objects of a lower one; absent, 0. */
  readonly layer?: number;
}

/** A zone or a section: a zone is one on the page itself. What it holds is placed on the page too. */
export interface Section extends Item {
  readonly typeName: "section";
  readonly name: string;
  readonly color: string | null;
}

export interface Screen extends Item {
  readonly typeName: "screen";
  readonly name: string;
  /** The screen it was just copied from, whose page it shows until it has a file of its own. */
  readonly copyOf?: string;
}

/** Part of a text written another way, from a UTF-16 unit of it up to another. */
export interface Mark {
  readonly from: number;
  readonly to: number;
  readonly bold?: true;
  readonly italic?: true;
  readonly strike?: true;
  readonly code?: true;
  readonly link?: string;
}

interface Drawn extends Item {
  readonly typeName: "object";
  readonly color: string | null;
}

/** What is drawn in a box, which may be turned about its middle. */
interface Turned {
  /** Degrees, clockwise; `x`, `y`, `w` and `h` stay those of the object unturned. */
  readonly angle?: number;
}

interface Written {
  readonly marks?: readonly Mark[];
  /** In board pixels; absent, the middle one (`SIZE`). */
  readonly size?: 16 | 28 | 36;
  readonly font?: "hand" | "code";
}

/** How a line is drawn: so many times its unit wide, once when a part is absent. */
export interface Lined {
  readonly width?: (typeof LIMITS.lineWidths)[number];
  readonly unit?: (typeof LIMITS.lineUnits)[number];
  readonly dash?: "dashed" | "dotted";
}

export interface Arrow extends Drawn, Lined {
  readonly kind: "arrow";
  /** From `x` and `y`, its start: one may lie left of it, or above. */
  readonly points: readonly Point[];
  readonly fromId: string | null;
  readonly toId: string | null;
  readonly head?: "none";
  readonly tail?: "arrow";
  readonly route?: "elbow" | "curve";
  readonly label?: {
    readonly text: string;
    readonly marks?: readonly Mark[];
    readonly at?: number;
  };
}

/** A line drawn freehand. */
export interface Stroke extends Drawn, Omit<Lined, "dash"> {
  readonly kind: "draw";
  /** From `x` and `y`, as an arrow's. */
  readonly points: readonly Point[];
  /** How hard it was pressed at each of its points, from 0 to 1; absent, its speed tells it. */
  readonly pressures?: readonly number[];
}

export interface Note extends Drawn, Turned, Written {
  readonly kind: "note";
  readonly text: string;
}

export interface Shape extends Drawn, Turned, Written, Lined {
  readonly kind: "shape";
  readonly shape: "rectangle" | "ellipse" | "diamond";
  readonly fill?: string;
  readonly round?: true;
  readonly text?: string;
  readonly align?: "start" | "center" | "end";
}

export interface Picture extends Drawn, Turned {
  readonly kind: "image";
  readonly fileKey: string;
  readonly video?: { readonly fileKey: string };
}

export type BoardObject = Arrow | Stroke | Note | Shape | Picture;

export type BoardItem = Section | Screen | BoardObject;

/** Whether it is made of points, and has no angle. */
export function isLine(item: BoardItem): item is Arrow | Stroke {
  return item.typeName === "object" && (item.kind === "arrow" || item.kind === "draw");
}

/** In degrees, clockwise. */
export function angleOf(item: BoardItem): number {
  return item.typeName === "object" && !isLine(item) ? (item.angle ?? 0) : 0;
}
