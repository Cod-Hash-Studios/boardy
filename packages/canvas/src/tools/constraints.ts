import type { Bounds, Point } from "../geometry/bounds";
import type { Geometry } from "../geometry/geometry";
import type { Guide } from "../render/interaction";
import type { Editor } from "./editor";
import type { Constraint, Held, Hold, Pointer } from "./tool";

/** What bends the gesture under way: each constraint in turn, on what the one before made of it. */
export class Constraints {
  readonly #holds: readonly Hold[];
  guides: readonly Guide[] = [];
  target: Geometry | null = null;

  constructor(constraints: readonly Constraint[], held: Held, editor: Editor) {
    this.#holds = constraints.flatMap((constraint) => constraint(held, editor) ?? []);
  }

  /** The way a gesture goes, `delta` when nothing bends it. */
  adjust(delta: Point, boxAt: (delta: Point) => Bounds, pointer: Pointer): Point {
    this.guides = [];
    this.target = null;
    let way = delta;
    for (const hold of this.#holds) {
      const adjusted = hold.adjust?.(way, boxAt, pointer);
      if (!adjusted) continue;
      way = adjusted.delta;
      this.guides = [...this.guides, ...(adjusted.guides ?? [])];
      this.target = adjusted.target ?? this.target;
    }
    return way;
  }

  drop(pointer: Pointer): void {
    for (const hold of this.#holds) hold.drop?.(pointer);
  }
}
