import type { ArrowPath } from "../arrows/path";
import type { Bounds } from "../geometry/bounds";
import type { BoardObject } from "../model/board-item";
import type { Picture, Still } from "./tiles";

/** A zone or a section: a tinted box and its name. */
export interface Frame extends Bounds {
  readonly id: string;
  readonly name: string;
  readonly kind: "zone" | "section";
  /** `0xRRGGBB`, as every colour here. */
  readonly fill: number;
  /** What its name stands on, and is written in. */
  readonly pill: number;
  readonly pillInk: number;
  /** The room it keeps for its name under its top edge, in board pixels; with none, it stands above. */
  readonly band: number;
  /** Its place in the one pile frames, screens and drawings make: drawn in rising whole numbers. */
  readonly order: number;
}

/** A screen: its image and its name. */
export interface Screen extends Still {
  readonly name: string;
  /** What stands over it at the end of its name's line, in CSS pixels: the name stops short of it. */
  readonly nameEnd: number;
  readonly order: number;
}

/** A shape, an arrow, a stroke, a text or an image, and what its record does not say. */
export interface Drawing {
  readonly object: BoardObject;
  readonly order: number;
  /** What its line is drawn in, `0xRRGGBB`. */
  readonly ink: number;
  /** And its words, which read on what is under them. */
  readonly wordsInk: number;
  /** Where an arrow goes, on the board: what its ends are on bends it. */
  readonly path?: ArrowPath;
  /** An image's own, or a video's first. */
  readonly pictures?: readonly Picture[];
}

/** A face words are written in, by the CSS `font-family` it is asked by. */
export interface Face {
  readonly family: string;
  /** Where its file is read, on this origin; none for one the machine has. */
  readonly url?: string;
}

/** The faces of the words drawn on the board: `plain` where a text names none. */
export type Faces = Readonly<Record<"plain" | "hand" | "code", Face>>;

/** Words of one look on one line, from the top left corner of their writing. */
export interface Run {
  readonly text: string;
  readonly x: number;
  /** The middle of the line. */
  readonly y: number;
  readonly w: number;
  readonly face: Face;
  readonly bold?: true;
  readonly italic?: true;
  readonly strike?: true;
  /** The address it leads to: it is underlined. */
  readonly link?: string;
}

/** Words as they are laid, in board pixels. */
export interface Writing {
  readonly size: number;
  readonly ink: number;
  readonly runs: readonly Run[];
}

/** The colours and the font the board is drawn with, read from the theme by the caller. */
export interface Look {
  /** Every colour is `0xRRGGBB`. */
  readonly background: number;
  /** A screen's name. */
  readonly screenTitle: number;
  /** What is hovered, selected, or taken by the marquee. */
  readonly accent: number;
  /** The lines an object moved is aligned by. */
  readonly guide: number;
  /** The inside of a handle. */
  readonly handle: number;
  /** Someone's name, on their own colour. */
  readonly peerName: number;
  /** The ink of a screen whose first image is not there yet, laid thin over what it stands on. */
  readonly blank: number;
  /** The CSS `font-family` titles are written in, loaded before the board opens. */
  readonly fontFamily: string;
}
