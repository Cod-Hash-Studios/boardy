"use client";

import {
  ArrowUpRight,
  Circle,
  Diamond,
  Eraser,
  Frame,
  Hand,
  ImagePlus,
  Lasso,
  type LucideIcon,
  Minus,
  MousePointer2,
  Pencil,
  Square,
  StickyNote,
  Tag,
  Type,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode, RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hint } from "@/components/ui/tooltip";
import type { BoardControls, CanvasTool } from "../canvas/board-controls";
import type { BoardAct } from "./board-acts";
import { type BarAct, BarButton } from "./board-bar";
import { IMAGE_EVENT } from "./board-events";
import { IMAGE_TYPES, SVG_TYPE, VIDEO_TYPES } from "./use-place-image";

/** The tools that draw an object the properties panel sets the look of. */
export const DRAWING_TOOLS: ReadonlySet<CanvasTool> = new Set([
  "rectangle",
  "ellipse",
  "diamond",
  "line",
  "arrow",
  "pencil",
  "text",
]);

/** Each tool, and the key the board answers with it. */
const TOOLS: readonly { tool: CanvasTool; icon: LucideIcon; key: string }[] = [
  { tool: "select", icon: MousePointer2, key: "v" },
  { tool: "hand", icon: Hand, key: "h" },
  // One tool draws every container (BRD-03): on the page it is the tinted ground, inside another
  // its section.
  { tool: "section", icon: Frame, key: "f" },
  { tool: "rectangle", icon: Square, key: "r" },
  { tool: "ellipse", icon: Circle, key: "o" },
  { tool: "diamond", icon: Diamond, key: "d" },
  { tool: "line", icon: Minus, key: "l" },
  { tool: "arrow", icon: ArrowUpRight, key: "a" },
  { tool: "pencil", icon: Pencil, key: "p" },
  { tool: "text", icon: Type, key: "t" },
  { tool: "lasso", icon: Lasso, key: "q" },
  { tool: "eraser", icon: Eraser, key: "e" },
];

/** The tools, and what is placed at once, as acts the dock and the palette both show. */
export function useBoardTools({
  engine,
  onTool,
  picker,
}: {
  engine: BoardControls | null;
  onTool: (tool: CanvasTool) => void;
  /** The dock's field of images and videos. */
  picker: RefObject<HTMLInputElement | null>;
}): { tools: readonly (BoardAct & { id: CanvasTool })[]; placed: readonly BoardAct[] } {
  const t = useTranslations("boards.board");
  const tools = TOOLS.map(({ tool, icon, key }) => ({
    id: tool,
    label: t(`tools.${tool}`),
    icon,
    keys: key.toUpperCase(),
    run: () => onTool(tool),
  }));
  // BRD-52: a sticky note or a tag where the view looks, its words typed at once.
  const placed: BoardAct[] = (["sticky", "tag"] as const).map((note) => ({
    id: note,
    label: t(`tools.${note}`),
    icon: note === "sticky" ? StickyNote : Tag,
    run: () => {
      onTool("select");
      engine?.addNote(note);
    },
  }));
  // BRD-06: an image or a video chosen goes where the view looks; one dropped or pasted, where it lands.
  placed.push({
    id: "image",
    label: t("tools.image"),
    icon: ImagePlus,
    run: () => picker.current?.click(),
  });
  return { tools, placed };
}

/** The board's tools at the foot of its window, by who arranges. */
export function BoardTools({
  tools,
  placed,
  tool,
  picker,
  comment,
  ask,
  hidden,
  onPointerUp,
}: ReturnType<typeof useBoardTools> & {
  /** What picks a point of a screen to write on (CMT-01); none for who may not. */
  comment: BarAct | null;
  /** What asks the agent of this machine, by its mark (BRD-75); none without one. */
  ask: { label: string; mark: ReactNode; run: () => void } | null;
  /** The field stands in its place. */
  hidden: boolean;
  /** The one in hand. */
  tool: CanvasTool;
  picker: RefObject<HTMLInputElement | null>;
  onPointerUp: React.PointerEventHandler<HTMLElement>;
}) {
  const t = useTranslations("boards.board");
  return (
    <div
      role="toolbar"
      aria-label={t("tools.label")}
      onPointerUp={onPointerUp}
      hidden={hidden}
      className="dock-bar mx-auto flex gap-1 rounded-surface board-surface p-2 duration-(--duration-base) ease-out animate-in fade-in-0"
    >
      {tools.map(({ id, label, icon: Icon, keys, run }) => (
        <Hint key={id} label={label} shortcut={keys}>
          <Button
            variant={tool === id && !comment?.isOn ? "default" : "ghost"}
            size="icon-sm"
            aria-pressed={tool === id && !comment?.isOn}
            aria-keyshortcuts={keys?.toLowerCase()}
            onClick={run}
          >
            <Icon aria-hidden />
          </Button>
        </Hint>
      ))}
      {placed.map(({ id, label, icon: Icon, run }) => (
        <Hint key={id} label={label}>
          <Button variant="ghost" size="icon-sm" onClick={run}>
            <Icon aria-hidden />
          </Button>
        </Hint>
      ))}
      {comment ? <BarButton act={comment} side="top" /> : null}
      {ask ? (
        <Hint label={ask.label}>
          <Button variant="ghost" size="icon-sm" aria-expanded={hidden} onClick={ask.run}>
            {ask.mark}
          </Button>
        </Hint>
      ) : null}
      <Input
        ref={picker}
        type="file"
        multiple
        accept={[...IMAGE_TYPES, SVG_TYPE, ...VIDEO_TYPES, ".mov"].join(",")}
        tabIndex={-1}
        aria-hidden
        // Out of the layout altogether: the field's own full width would let the board scroll.
        className="hidden"
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          event.currentTarget.value = "";
          if (files.length > 0)
            window.dispatchEvent(new CustomEvent(IMAGE_EVENT, { detail: files }));
        }}
      />
    </div>
  );
}
