import type { MeasureOf } from "../shapes/worded";
import { SIZE } from "../shapes/words";
import { type RunMeasure, widthOf } from "./drawing-words";
import { fontOf, loadFace } from "./faces";
import type { Face, Faces } from "./scene";

/** Measures words as they are drawn. */
export class Ruler {
  readonly #faces: Faces;
  readonly #onRead: () => void;
  readonly #read = new Set<Face>();
  readonly #ink: CanvasRenderingContext2D;

  /** `onRead` is told of a face whose file is there at last: what was measured in it is another width. */
  constructor(faces: Faces, onRead: () => void) {
    this.#faces = faces;
    this.#onRead = onRead;
    const ink = document.createElement("canvas").getContext("2d");
    if (!ink) throw new Error("The browser gave no 2D canvas to measure words on");
    this.#ink = ink;
  }

  readonly measure: RunMeasure = (text, look, size) => {
    this.#load(look.face);
    // Measured large and brought down: a browser may round what it measures small.
    this.#ink.font = fontOf(look, 100);
    return this.#ink.measureText(text).width * (size / 100);
  };

  readonly measureOf: MeasureOf =
    ({ marks, size = SIZE, font }) =>
    (part, from) => {
      const look = { marks, face: this.#faces[font ?? "plain"], size };
      return widthOf(part, from, look, this.#faces, this.measure);
    };

  /** How far under the middle of its line the canvas stands a face's letters. */
  baselineOf(face: Face, size: number): number {
    const [middle, own] = [this.#boxOf(face, 1000, "middle"), this.#boxOf(face, 1000)];
    return ((own.fontBoundingBoxAscent - middle.fontBoundingBoxAscent) * size) / 1000;
  }

  /**
   * And how far a page stands them: it counts whole pixels of the display, what a face takes over and
   * under its baseline as the room left over the line.
   */
  laidBaselineOf(face: Face, size: number, line: number, density: number): number {
    const own = this.#boxOf(face, size * density);
    const over = Math.round(own.fontBoundingBoxAscent);
    const room = line * density - over - Math.round(own.fontBoundingBoxDescent);
    return (over + Math.floor(room / 2)) / density - line / 2;
  }

  #boxOf(face: Face, size: number, baseline: CanvasTextBaseline = "alphabetic"): TextMetrics {
    this.#ink.font = fontOf({ face }, size);
    this.#ink.textBaseline = baseline;
    return this.#ink.measureText("x");
  }

  /** A face not read yet is measured as the one that stands in for it. */
  #load(face: Face): void {
    if (!face.url || this.#read.has(face)) return;
    this.#read.add(face);
    if (document.fonts.check(`20px ${face.family}`) && isKnown(face)) return;
    void loadFace(face, document.fonts).then(this.#onRead);
  }
}

/** Whether the page has a face by this name: a check alone is true of a name nobody knows. */
function isKnown({ family }: Face): boolean {
  for (const face of document.fonts) if (face.family === family) return true;
  return false;
}
