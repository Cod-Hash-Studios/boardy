import type { BoardNodeDTO, BoardObject, PageDTO } from "@app/types/modules/boards/dto";
import {
  AppWindow,
  ArrowUpRight,
  Circle,
  Diamond,
  Film,
  Frame,
  Image,
  type LucideIcon,
  Minus,
  Pencil,
  Square,
  Type,
} from "lucide-react";

/** What a line of the page's layers stands for (BRD-55): what a person drew, or a screen. */
export type PageLayerKind =
  | "section"
  | "screen"
  | "text"
  | "rectangle"
  | "ellipse"
  | "diamond"
  | "arrow"
  | "line"
  | "drawing"
  | "image"
  | "video";

/** Each with the icon its tool has in the bar. */
export const PAGE_ICONS: Record<PageLayerKind, LucideIcon> = {
  section: Frame,
  screen: AppWindow,
  text: Type,
  rectangle: Square,
  ellipse: Circle,
  diamond: Diamond,
  arrow: ArrowUpRight,
  line: Minus,
  drawing: Pencil,
  image: Image,
  video: Film,
};

export interface PageLayer {
  /** Its id on the page. */
  at: string;
  kind: PageLayerKind;
  words: string;
  children: readonly PageLayer[];
  locked: boolean;
}

/** What something drawn is. */
export function drawnKind(object: BoardObject): PageLayerKind {
  switch (object.kind) {
    case "note":
      return "text";
    case "shape":
      return object.shape;
    case "arrow":
      return object.head === "none" && !object.tail ? "line" : "arrow";
    case "draw":
      return "drawing";
    case "image":
      return object.video ? "video" : "image";
  }
}

/** What is written in something drawn, on one line; empty where nothing is. */
export function drawnWords(object: BoardObject): string {
  const written =
    object.kind === "arrow" ? object.label?.text : "text" in object ? object.text : undefined;
  return (written ?? "").replace(/\s+/g, " ").trim();
}

const inPlace = (one: { x: number; y: number }, other: { x: number; y: number }) =>
  one.y - other.y || one.x - other.x;

const lineOf = (node: BoardNodeDTO, children: readonly PageLayer[]): PageLayer => ({
  at: node.id,
  kind: node.object ? drawnKind(node.object) : "section",
  words: node.object ? drawnWords(node.object) : node.name.trim(),
  children,
  locked: Boolean((node.object ?? node).locked),
});

/**
 * What the page holds, each section with what is in it: its sections, then its screens, then what
 * is drawn, each as a page is read, from the top then from the left.
 */
export function pageLayersOf(page: Pick<PageDTO, "nodes" | "screens">): PageLayer[] {
  const nodes = Map.groupBy([...page.nodes].sort(inPlace), ({ parentId }) => parentId);
  const screens = Map.groupBy([...page.screens].sort(inPlace), ({ parentId }) => parentId);
  const heldBy = (id: string | null): PageLayer[] => {
    const held = nodes.get(id) ?? [];
    return [
      ...held.filter(({ kind }) => kind !== "object").map((node) => lineOf(node, heldBy(node.id))),
      ...(screens.get(id) ?? []).map((screen) => ({
        at: screen.id,
        kind: "screen" as const,
        words: screen.title,
        children: [],
        locked: Boolean(screen.locked),
      })),
      ...held.filter(({ kind }) => kind === "object").map((node) => lineOf(node, [])),
    ];
  };
  return heldBy(null);
}
