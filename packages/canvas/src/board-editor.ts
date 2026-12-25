import { orderBindings } from "./arrange/order";
import { type ArrowLook, ArrowTool, withArrows } from "./arrows/arrow-tool";
import { Arrows } from "./arrows/arrows";
import { holdingKeys } from "./frames/commands";
import { landing, settleCommands } from "./frames/homes";
import { SectionTool } from "./frames/section-tool";
import { keepWhole } from "./frames/whole";
import { EraserTool } from "./freehand/eraser-tool";
import { strokeOutline } from "./freehand/ink";
import { PencilTool, type StrokeLook } from "./freehand/pencil-tool";
import type { Point } from "./geometry/bounds";
import type { Arrow, BoardItem } from "./model/board-item";
import type { RecordStore } from "./model/record-store";
import { shapeOutline } from "./shapes/shape-outline";
import { type LineLook, LineTool, type ShapeLook, ShapeTool } from "./shapes/shape-tools";
import { snapping } from "./snap/snapping";
import { Editor } from "./tools/editor";
import { HandTool } from "./tools/hand-tool";
import { LassoTool } from "./tools/lasso-tool";
import { SelectTool } from "./tools/select-tool";
import { TextTool } from "./tools/text-tool";
import type { Follower } from "./tools/tool";

export interface BoardEditorParts {
  readonly store: RecordStore<BoardItem>;
  readonly newId: () => string;
  /** What a zone and a section are named until a person names them. */
  readonly names: { readonly zone: string; readonly section: string };
  /** What the person chose for what they draw next, asked as they draw it. */
  readonly looks?: {
    readonly shape?: () => ShapeLook;
    readonly line?: () => LineLook;
    readonly arrow?: () => ArrowLook;
    readonly stroke?: () => StrokeLook;
  };
  /** The size of an arrow's words, on the board. */
  readonly labelSize?: (arrow: Arrow) => { readonly w: number; readonly h: number };
  /** What else follows a change, a text's height: arrows reach what these leave. */
  readonly followers?: readonly Follower[];
  /** Its words, its name or its page are asked for; `byName`, by a press on its name. */
  readonly onOpen?: (item: BoardItem, byName: boolean) => void;
  /** A text begins there, on the board: nothing is on it until it says something. */
  readonly onWrite?: (at: Point) => void;
  /** Whether the board runs on once thrown; it does without. */
  readonly runs?: () => boolean;
}

/**
 * The whole editor over a board's records: every tool, and the rules of a board. The order is part of
 * it: a loop is undone before the editor walks it, a drop is read where snapping lands it, and arrows
 * go last to what all else moved.
 */
export function openEditor(parts: BoardEditorParts) {
  const { store, looks = {}, followers = [], onWrite = () => {} } = parts;
  const stopKeeping = keepWhole(store);
  const arrows = new Arrows(store, parts.labelSize);
  const editor = new Editor({
    store,
    newId: parts.newId,
    ...(parts.onOpen ? { onOpen: parts.onOpen } : {}),
    tools: [
      withArrows(new SelectTool(onWrite), arrows),
      new HandTool(parts.runs),
      new LassoTool(),
      new SectionTool(parts.names),
      new ShapeTool("rectangle", looks.shape),
      new ShapeTool("ellipse", looks.shape),
      new ShapeTool("diamond", looks.shape),
      new LineTool(looks.line),
      new ArrowTool(looks.arrow),
      new PencilTool(looks.stroke),
      new TextTool(onWrite),
      new EraserTool(),
    ],
    constraints: [snapping, landing],
    followers: [...followers, arrows.follow],
    bindings: [
      ...holdingKeys,
      ...orderBindings,
      { key: "Escape", run: (one: Editor) => one.take() },
    ],
    outlines: [arrows.outline, shapeOutline, strokeOutline],
  });
  const stopSettling = settleCommands(editor);
  // Of this person's own changes, the arrows are written again.
  const stopRefreshing = store.listen(({ added, updated, removed }, source) => {
    if (source === "local") return;
    editor.refresh(arrows.tiedTo([...added.keys(), ...updated.keys(), ...removed.keys()]));
  });
  return {
    editor,
    arrows,
    close() {
      editor.close();
      stopSettling();
      stopRefreshing();
      arrows.close();
      stopKeeping();
    },
  };
}
