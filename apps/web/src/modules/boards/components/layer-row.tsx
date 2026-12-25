"use client";

import type { ScreenTreeNodeDTO } from "@app/types/modules/screens/dto";
import {
  Box,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Component,
  Eye,
  EyeOff,
  Film,
  Frame,
  Heading,
  Image,
  Link2,
  List,
  Lock,
  LockOpen,
  type LucideIcon,
  Menu,
  PanelBottom,
  PanelTop,
  RectangleHorizontal,
  Square,
  Table,
  TextCursorInput,
  Type,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps, ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { LayerNode, LayerRow, Where } from "./layer-rows";

/** A line's height, `h-8` as a figure: the list places its lines by it. */
export const ROW_HEIGHT = 32;
const INDENT = 14;

export const KIND_ICONS: Record<ScreenTreeNodeDTO["kind"], LucideIcon> = {
  title: Heading,
  text: Type,
  button: RectangleHorizontal,
  link: Link2,
  image: Image,
  video: Film,
  field: TextCursorInput,
  list: List,
  item: Square,
  table: Table,
  navigation: Menu,
  header: PanelTop,
  footer: PanelBottom,
  form: ClipboardList,
  section: Frame,
  part: Component,
  block: Box,
};

function Words({ text, match }: { text: string; match: LayerRow["match"] }) {
  if (!match) return text;
  return (
    <>
      {text.slice(0, match[0])}
      <mark className="bg-warning-mark text-inherit">{text.slice(...match)}</mark>
      {text.slice(match[1])}
    </>
  );
}

/** A line's own act: under the pointer, or for as long as what it says holds. */
function Act({
  label,
  on,
  onPress,
  children,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      // The keyboard does it from the line, by its keys (`layers-tab.tsx`).
      tabIndex={-1}
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        onPress();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      className={cn(
        "relative grid size-6 shrink-0 place-items-center rounded-item text-muted-foreground hover:text-foreground [&_svg]:size-4",
        on ? "" : "hidden group-hover/layer:grid",
      )}
    >
      {children}
    </button>
  );
}

/** One line of the layers: what a thing is, its name, what it holds, and its acts (BRD-55). */
export function LayerLine<N extends LayerNode<N>>({
  id,
  row,
  icon: Icon,
  kind,
  name,
  selected,
  pointed = false,
  active,
  drop = null,
  onToggle,
  onPick,
  onPoint,
  onRename,
  renamed,
  onHide,
  onLock,
  drag,
}: {
  id: string;
  row: LayerRow<N>;
  icon: LucideIcon;
  /** What it is, in the person's words. */
  kind: string;
  name: string;
  selected: boolean;
  /** Its element is under the pointer in the screen's page. */
  pointed?: boolean;
  /** Where the arrows are. */
  active: boolean;
  drop?: Where | null;
  onToggle: () => void;
  onPick: (event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => void;
  /** The pointer came over it: its element is outlined in the page. */
  onPoint?: () => void;
  onRename?: (() => void) | undefined;
  /** Told its new name, while it is being renamed. */
  renamed?: ((name: string) => void) | undefined;
  onHide?: (() => void) | undefined;
  onLock?: (() => void) | undefined;
  drag?: Pick<
    ComponentProps<"div">,
    "draggable" | "onDragStart" | "onDragOver" | "onDragEnd" | "onDrop"
  >;
}) {
  const t = useTranslations("boards.board.layers");
  const { node, level, open } = row;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    // biome-ignore lint/a11y/useFocusableInteractive: the tree alone holds the focus, and names its active line
    <div
      id={id}
      role="treeitem"
      aria-label={t("line", { kind, name })}
      aria-level={level}
      aria-expanded={open ?? undefined}
      aria-selected={selected}
      aria-setsize={row.size}
      aria-posinset={row.position}
      onClick={onPick}
      onPointerEnter={onPoint}
      onDoubleClick={onRename}
      {...drag}
      style={{ paddingInlineStart: 4 + (level - 1) * INDENT }}
      className={cn(
        "group/layer relative flex h-8 items-center gap-1 rounded-item pe-1 type-label outline-none select-none hover:bg-muted",
        node.hidden ? "text-muted-foreground" : "text-foreground",
        pointed && "bg-muted",
        selected && "bg-selected font-medium text-foreground hover:bg-selected",
        active && "group-focus-visible/layers:focus-ring group-focus-visible/layers:ring-ring",
        drop === "inside" && "focus-ring ring-ring",
        drop === "before" &&
          "before:absolute before:inset-x-1 before:top-0 before:h-1 before:rounded-full before:bg-primary",
        drop === "after" &&
          "after:absolute after:inset-x-1 after:bottom-0 after:h-1 after:rounded-full after:bg-primary",
      )}
    >
      {open === null ? (
        <span className="size-4 shrink-0" />
      ) : (
        <button
          type="button"
          tabIndex={-1}
          aria-label={t(open ? "fold" : "unfold")}
          className="grid h-full w-4 shrink-0 place-items-center text-muted-foreground"
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Chevron aria-hidden className="size-3" />
        </button>
      )}
      <Icon
        aria-hidden
        className={cn(
          "size-4 shrink-0",
          node.kind === "part" ? "text-info-text" : "text-muted-foreground",
        )}
      />
      {renamed ? (
        <Input
          autoFocus
          aria-label={t("name")}
          defaultValue={node.words}
          maxLength={60}
          onFocus={(event) => event.currentTarget.select()}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onBlur={(event) => renamed(event.currentTarget.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") event.currentTarget.value = node.words;
            // The focus back to the tree is the blur that says the name, once.
            if (event.key === "Enter" || event.key === "Escape")
              event.currentTarget.closest<HTMLElement>("[role=tree]")?.focus();
          }}
          className="h-6 flex-1 px-1"
        />
      ) : (
        <span title={name} className="min-w-0 flex-1 truncate">
          <Words text={name} match={row.match} />
        </span>
      )}
      {node.children.length > 1 && !open && !renamed ? (
        <span className="type-caption text-muted-foreground group-hover/layer:hidden">
          {node.children.length}
        </span>
      ) : null}
      {onHide && !renamed ? (
        <Act label={t(node.hidden ? "show" : "hide")} on={Boolean(node.hidden)} onPress={onHide}>
          {node.hidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </Act>
      ) : null}
      {onLock && !renamed ? (
        <Act label={t(node.locked ? "unlock" : "lock")} on={Boolean(node.locked)} onPress={onLock}>
          {node.locked ? <Lock aria-hidden /> : <LockOpen aria-hidden />}
        </Act>
      ) : null}
    </div>
  );
}
