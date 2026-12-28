import type { WallPicture } from "./library-wall";

/** An image from the person's disk, put with the references (ASK-01). */
export interface OwnFile {
  readonly kind: "file";
  readonly file: File;
}

/** "See all", asked of the canvas mounted. */
export const FIT_EVENT = "board:fit";

export const fitPage = () => window.dispatchEvent(new Event(FIT_EVENT));

/** The same once the screens `paths` names, just written, are on the page. */
export const LANDED_EVENT = "board:landed";

export const fitLanded = (paths: readonly string[]) =>
  window.dispatchEvent(new CustomEvent(LANDED_EVENT, { detail: paths }));

/** An image chosen by the image tool, handed to the canvas mounted (its `detail`, a `File`). */
export const IMAGE_EVENT = "board:image";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A picture to put on the board (LIB-15), handed to the canvas mounted: `done` once it is drawn, or was refused. */
export interface ToPin {
  readonly one: WallPicture | OwnFile;
  /** Where its middle goes; `null`, with the other references. */
  readonly at: Point | null;
  /** The view stays where it is: something else is being looked at. */
  readonly isQuiet: boolean;
  /** Told whether it is on the board. */
  readonly done: (isThere: boolean) => void;
}
export const PIN_EVENT = "board:pin";

export const pinOnBoard = (
  one: ToPin["one"],
  at: Point | null,
  isQuiet = false,
): Promise<boolean> =>
  new Promise((done) => {
    const detail: ToPin = { one, at, isQuiet, done };
    // Taken by the canvas: with none mounted, nothing would ever answer.
    const isFree = window.dispatchEvent(new CustomEvent(PIN_EVENT, { detail, cancelable: true }));
    if (isFree) done(false);
  });
