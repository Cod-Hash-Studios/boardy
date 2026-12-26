import type { StyleValues } from "@app/types/modules/screens/channel";
import type { PageStore } from "../engine/page-store";
import type { LiveLink } from "../engine/presence";
import type { MinimapParts } from "./minimap";
import type { Placed } from "./sending";

type Ids = readonly string[];

/** The tools of the bar. */
export type CanvasTool =
  | "select"
  | "hand"
  | "section"
  | "rectangle"
  | "ellipse"
  | "diamond"
  | "line"
  | "arrow"
  | "pencil"
  | "text"
  | "lasso"
  | "eraser";

/** The view as what is laid over the canvas follows it: the page's shift, in its own units, and the zoom. */
export interface BoardView {
  x: number;
  y: number;
  zoom: number;
}

/** What of an object's look a person sets from the panel: each field absent is left as it is. */
export interface ObjectStyle {
  /** A line's width, an arrow's and a shape's outline alike, in the page's units (`LINE_WIDTHS`). */
  width?: number;
  dash?: "solid" | "dashed" | "dotted";
  /** What fills a shape; `null` for nothing. */
  fill?: string | null;
  /** A rectangle's and a diamond's corners, rounded or sharp. */
  round?: boolean;
  /** An arrow's end: its head, or none for a plain line. */
  head?: "arrow" | "none";
  /** An arrow's start: a head there too, or none. */
  tail?: "arrow" | "none";
  /** How an arrow goes from an end to the other. */
  route?: "straight" | "curve" | "elbow";
  /** A text's face, and that of a shape's words. */
  font?: "plain" | "hand" | "code";
  /** A text's size, and that of a shape's words. */
  size?: 16 | 20 | 28 | 36;
  /** The side a shape's words are written from. */
  align?: "start" | "center" | "end";
}

/** The look the next object drawn takes: `ObjectStyle` but for a shape's words, and its colour. */
export interface DrawingStyle extends Required<Omit<ObjectStyle, "width" | "align">> {
  /**
   * Its line's width: one chosen, kept as it is wherever the next line is drawn, or `auto`, the one
   * that suits the zoom it is drawn at (`widthAt`).
   */
  width: number | "auto";
  /** Its line's and its text's colour; `null` for the board's ink. */
  color: string | null;
}

/** How the panel lines up what is selected: on an edge or a middle, or spaced evenly. */
export type Arrangement =
  "left" | "center" | "right" | "top" | "middle" | "bottom" | "spread-x" | "spread-y";

/** Where the objects selected go among the others' layers: in front, behind, or one step. */
export type Restacking = "front" | "back" | "forward" | "backward";

/** What the bars, the panels and the menus beside a board ask of what draws it (`EditingBoard`). */
export interface BoardControls {
  readonly page: Pick<PageStore, "subscribe" | "read">;
  readonly anyLocked: boolean;
  /** The keyboard back on the board. */
  focus(): void;
  repaint(): void;

  /** The view's centre, in the page's coordinates. */
  centre(): { x: number; y: number };
  fit(ids?: ReadonlySet<string>): void;
  /** Selected, and fitted in view; none, nothing is selected any more. */
  show(ids: ReadonlySet<string>): void;
  /** Selected where they are, the view left as it is. */
  select(ids: Ids): void;
  /** What these send to another page, and where it is on this one (BRD-72). */
  going(ids: Ids): readonly Placed[];
  onView(tell: (view: BoardView) => void): () => void;
  onClick(tell: (at: { x: number; y: number }) => void): () => void;
  onMenu(tell: (at: { x: number; y: number }, ids: Ids) => void): () => void;

  undo(entryId?: string): Promise<void>;
  redo(): Promise<void>;
  arrange(ids: Ids, how: Arrangement): void;
  restack(ids: Ids, how: Restacking): void;
  group(ids: Ids): void;
  ungroup(ids: Ids): void;
  lock(ids: Ids, locked: boolean): void;
  unlockAll(): void;
  remove(ids: Ids): void;
  recolor(ids: Ids, color: string | null): void;
  resize(ids: Ids, size: { w?: number; h?: number }): void;
  restyle(ids: Ids, style: ObjectStyle): void;
  inkOf(ids: Ids): string;
  setDefaults(style: DrawingStyle): void;

  connect(live: LiveLink | null): void;
  follow(userId: string | null, taken?: () => void): void;
  setCursors(on: boolean): void;

  /** Elements of a screen, by their places in that version of its file, selected in its page; none, let go. */
  pickElements(screenId: string, sha256: string, at: readonly number[]): void;
  /** One outlined there as under the pointer; `null`, no more. */
  hoverElement(screenId: string, sha256: string, at: number | null): void;
  /** Style values seen on them and written nowhere; `null` takes them off. */
  previewElement(
    screenId: string,
    sha256: string,
    at: readonly number[],
    values: StyleValues | null,
  ): void;
  screenEditing(screenId: string): void;
  screenEdited(screenId: string, sha256: string | null): void;

  /** The page in small, drawn in these until the answer is called (BRD-64). */
  openMinimap(parts: MinimapParts): () => void;
  addNote(kind: "sticky" | "tag"): void;
  /** Whether the screens' loops play (BRD-62). */
  setLoops(on: boolean): void;
  setGround(ground: "plain" | "dots" | "grid"): void;
  capture(side: number): Promise<HTMLCanvasElement | null>;
  /** These and what they hold, as SVG, a screen by its image; `null` where nothing is drawn. */
  svgOf(ids: Ids): Promise<string | null>;
}
