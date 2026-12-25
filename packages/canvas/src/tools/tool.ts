import type { Bounds, Point } from "../geometry/bounds";
import type { Geometry } from "../geometry/geometry";
import type { BoardItem } from "../model/board-item";
import type { Guide, SelectionBox } from "../render/interaction";
import type { Editor } from "./editor";
import type { ResizeGrip } from "./grips";

export interface Modifiers {
  readonly shift: boolean;
  readonly alt: boolean;
  /** ⌘ on a Mac, Ctrl elsewhere: the app knows which. */
  readonly command: boolean;
}

/** The pointer as the app hears it. */
export interface PointerInput extends Modifiers {
  /** In the view, in CSS pixels. */
  readonly view: Point;
  /** In milliseconds, on the clock `tick()` is given. */
  readonly time: number;
  /** As the DOM numbers it: 0, the main one, absent. */
  readonly button?: number;
  /**
   * How hard it presses, from 0 to 1, where a device tells it; once lifted, how hard it did last. As
   * browsers say it, one that cannot tell is always at 0.5.
   */
  readonly pressure?: number;
  /** The item whose name is under the pointer, where the board's geometry says something else. */
  readonly named?: string;
}

/** The pointer as a tool reads it. */
export interface Pointer extends PointerInput {
  readonly board: Point;
  /** 2 for the second of two presses close in time and place, and so on. */
  readonly clicks: number;
}

export interface KeyInput extends Modifiers {
  /** As the DOM names it: `ArrowLeft`, `Escape`, or what the key prints. */
  readonly key: string;
  /** Where the key is, as the DOM names it (`BracketRight`), whatever it prints. */
  readonly code?: string;
  /** Held down, and sent again. */
  readonly repeat: boolean;
}

export interface WheelInput extends Modifiers {
  readonly view: Point;
  readonly dx: number;
  readonly dy: number;
  /** Two fingers that spread, which browsers tell as a wheel with Ctrl; `command` alone zooms by steps. */
  readonly pinch: boolean;
  /** Told by notches, as a mouse's wheel is: it goes there in a few frames, never in one jump. */
  readonly glides?: boolean;
}

export type Cursor =
  | { readonly kind: "default" | "hand" | "grabbing" | "cross" | "text" | "copy" }
  /** Its direction, in radians, clockwise from the right. */
  | { readonly kind: "resize" | "rotate"; readonly angle: number };

/**
 * A tool: what a press is for, while it is in hand. The editor holds the state every tool shares, at
 * rest, pressed, then dragging past 4 px; a tool answers for each.
 */
export interface Tool {
  readonly id: string;
  /** The letter that takes it in hand. */
  readonly letter?: string;
  /** Shown at rest, where `hover()` shows no other. */
  readonly cursor: Cursor;
  /**
   * What Enter draws about the middle of the view, from its first corner to the other, in CSS pixels:
   * none, for a click there. Absent, it draws nothing.
   */
  readonly entered?: Point;
  press(pointer: Pointer, editor: Editor): Press | null;
  /** The pointer moves, not pressed. */
  hover?(pointer: Pointer, editor: Editor): void;
  /** A key, not during a gesture. Answers whether it was for this tool. */
  key?(key: KeyInput, editor: Editor): boolean;
  /** Another tool is taken in hand. */
  leave?(editor: Editor): void;
}

/** A press, not yet a click or a drag. */
export interface Press {
  /** Released where it was pressed. */
  click?(pointer: Pointer): void;
  /** Slid past 4 px: begins at the press, `start`, and is told at once where the pointer is. */
  drag?(start: Pointer): Gesture;
}

/** A drag. All it changes of the board is one step of the history, taken back whole by Escape. */
export interface Gesture {
  /** Also told of a modifier pressed, of a wheel and of the board scrolling under the pointer. */
  move(pointer: Pointer): void;
  end?(pointer: Pointer): void;
  /** Only for what it changed besides the board, the selection and what is shown. */
  cancel?(): void;
  /** Whether the view follows the pointer to its edge. */
  readonly scrolls?: boolean;
}

/** What a tool shows over the board. Each absent, what the selection says. */
export interface Shown {
  readonly hovered?: Geometry;
  readonly marquee?: Bounds;
  /** The selection's box, or `null` for none. */
  readonly box?: SelectionBox | null;
  /** The selected are not outlined: they move, and their outline would hide where they land. */
  readonly bare?: boolean;
}

/** What a gesture has in hand. */
export interface Held {
  readonly kind: "move" | "resize" | "point";
  /** What it changes, all that a section holds included: never what it lines up with. */
  readonly ids: ReadonlySet<string>;
  /** The side or the corner in hand, for a resize. */
  readonly grip?: ResizeGrip;
}

/**
 * What bends a gesture: snapping, an arrow's end that binds. Asked at each gesture's beginning, and
 * answers a `Hold` when it has something to say of it.
 */
export type Constraint = (held: Held, editor: Editor) => Hold | null;

export interface Hold {
  /**
   * The way the hand went since the press, in board pixels, and the box it gives: answers another
   * way, what shows it, or `null` to leave it.
   */
  adjust?(delta: Point, boxAt: (delta: Point) => Bounds, pointer: Pointer): Adjusted | null;
  /** The pointer is released: what it writes is part of the gesture's step. */
  drop?(pointer: Pointer): void;
}

export interface Adjusted {
  readonly delta: Point;
  readonly guides?: readonly Guide[];
  /** Outlined, what it would bind to or be dropped in. */
  readonly target?: Geometry;
}

/** What a transaction of this person's just did. */
export interface Written {
  readonly put: readonly BoardItem[];
  readonly removed: readonly BoardItem[];
}

/**
 * What must follow each change this person makes, whatever made it: an arrow bound to what moved, a
 * text's height. Called inside the transaction: it writes by `editor.store.put()`, never `write()`.
 */
export type Follower = (written: Written, editor: Editor) => void;

/** A key that acts whatever the tool in hand. A letter in lower case; an absent modifier is up. */
export interface Binding {
  /** What the key prints, or where it is: with Alt, a Mac's prints something else. */
  readonly key: string;
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly command?: boolean;
  run(editor: Editor): void;
}
