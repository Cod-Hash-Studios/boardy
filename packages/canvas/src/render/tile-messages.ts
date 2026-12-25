import type { Bounds } from "../geometry/bounds";
import type { Writing } from "./scene";
import type { Picture } from "./tiles";

/** What the worker is asked: a part of an image, or of words, drawn at a size. */
export interface CutRequest {
  readonly id: number;
  readonly of: Picture | WrittenWhole;
  /** As fractions of the image; it may run past its edges, where they are repeated. */
  readonly part: Bounds;
  readonly width: number;
  readonly height: number;
}

/** Words, and the box they are laid in. */
export interface WrittenWhole {
  readonly writing: Writing;
  readonly w: number;
  readonly h: number;
}

export interface CutAnswer {
  readonly id: number;
  /** `null` when the image could not be read. */
  readonly image: ImageBitmap | null;
}
