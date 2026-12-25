"use client";

import { SearchX } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { NothingToShow } from "@/components/query-state";
import { ROW_HEIGHT } from "./layer-row";
import { type LayerNode, type LayerRow, pathTo, rowsOf, windowOf } from "./layer-rows";

/** The view's height until the browser measured it. */
const UNMEASURED = 640;

/**
 * The lines of a tree as a person opened them, and the one the arrows are on. What is picked
 * elsewhere, `chosen` its place, has its line opened to, and scrolled to by `LayerList`.
 */
export function useLayerTree<N extends LayerNode<N>>(
  nodes: readonly N[],
  search: string,
  kindOf: (kind: N["kind"]) => string,
  chosen: N["at"] | undefined,
) {
  const [opened, setOpened] = useState<ReadonlyMap<N["at"], boolean>>(new Map());
  const [activeAt, setActiveAt] = useState<N["at"] | null>(null);
  const [revealed, setRevealed] = useState<N["at"]>();
  if (chosen !== revealed) {
    setRevealed(chosen);
    const path = chosen === undefined ? [] : pathTo(nodes, chosen);
    const line = path.pop();
    if (line) {
      setActiveAt(line.at);
      setOpened((was) => new Map([...was, ...path.map(({ at }) => [at, true] as const)]));
    }
  }
  return {
    rows: rowsOf(nodes, opened, search, kindOf),
    searched: search.trim() !== "",
    activeAt: activeAt ?? chosen,
    revealed,
    setActiveAt,
    toggle: ({ node, open }: LayerRow<N>) => setOpened((was) => new Map(was).set(node.at, !open)),
    /** Chosen here, `first` is in view: the arrows stay on the line pressed. */
    choose: (pressed: N["at"], first: N["at"] | undefined) => {
      setActiveAt(pressed);
      setRevealed(first);
    },
  };
}

export type LayerTree<N extends LayerNode<N>> = ReturnType<typeof useLayerTree<N>>;

/**
 * The lines of a tree, those in view alone drawn, walked with the arrows (WAI-ARIA APG, "Tree
 * View"). `onKey` is asked first, and says whether it answered.
 */
export function LayerList<N extends LayerNode<N>>({
  tree,
  label,
  unmatched,
  shortcuts,
  focused = false,
  onChoose,
  onKey,
  onLeave,
  children,
}: {
  tree: LayerTree<N>;
  label: string;
  /** What to look for instead, once a search found nothing. */
  unmatched: string;
  shortcuts?: string;
  /** Whether it comes with the focus. */
  focused?: boolean;
  onChoose: (row: LayerRow<N>, several: boolean) => void;
  onKey?: (event: KeyboardEvent, row: LayerRow<N>) => boolean;
  onLeave?: () => void;
  children: (row: LayerRow<N>, line: { id: string; active: boolean }) => ReactNode;
}) {
  const t = useTranslations("boards.board.layers");
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: UNMEASURED });
  const { rows, searched, activeAt, revealed, setActiveAt, toggle } = tree;
  const none = rows.length === 0;
  const measure = useEffectEvent((element: HTMLDivElement) =>
    setView({ top: element.scrollTop, height: element.clientHeight || UNMEASURED }),
  );
  // The list is drawn again once a search that found nothing is cleared.
  useEffect(() => {
    const element = list.current;
    if (none || !element) return;
    const sizes = new ResizeObserver(() => measure(element));
    sizes.observe(element);
    return () => sizes.disconnect();
  }, [none]);

  const come = useEffectEvent(() => {
    if (focused) list.current?.focus({ preventScroll: true });
  });
  useEffect(() => come(), []);

  const at = Math.max(
    0,
    rows.findIndex((row) => row.node.at === activeAt),
  );
  const active = rows[at];
  const { from, to } = windowOf(view, ROW_HEIGHT, rows.length);

  const goTo = (index: number) => {
    const next = Math.max(0, Math.min(rows.length - 1, index));
    const row = rows[next];
    const element = list.current;
    if (!row || !element) return;
    setActiveAt(row.node.at);
    const top = next * ROW_HEIGHT;
    const height = element.clientHeight || UNMEASURED;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + ROW_HEIGHT > element.scrollTop + height)
      element.scrollTop = top + ROW_HEIGHT - height;
    setView({ top: element.scrollTop, height });
  };
  const reveal = useEffectEvent(() => {
    const index = rows.findIndex((row) => row.node.at === activeAt);
    if (index >= 0) goTo(index);
  });
  useEffect(() => {
    if (revealed !== undefined) reveal();
  }, [revealed]);

  const answer = (event: KeyboardEvent, row: LayerRow<N>): boolean => {
    if (onKey?.(event, row)) return true;
    const command = event.metaKey || event.ctrlKey;
    if (event.altKey || (command && event.key !== "Enter" && event.key !== " ")) return false;
    switch (event.key) {
      case "ArrowDown":
        goTo(at + 1);
        return true;
      case "ArrowUp":
        goTo(at - 1);
        return true;
      case "Home":
        goTo(0);
        return true;
      case "End":
        goTo(rows.length - 1);
        return true;
      case "ArrowRight":
        if (row.open === false) toggle(row);
        else if (row.open) goTo(at + 1);
        return true;
      case "ArrowLeft": {
        const parent = row.parent?.node.at;
        if (row.open) toggle(row);
        else if (!searched && parent !== undefined)
          goTo(rows.findIndex((one) => one.node.at === parent));
        return true;
      }
      case "Enter":
      case " ":
        onChoose(row, event.shiftKey || command);
        return true;
      default:
        return false;
    }
  };

  return (
    <>
      <p
        role="status"
        className={searched && !none ? "type-caption text-muted-foreground" : "sr-only"}
      >
        {searched ? t("matches", { count: rows.length }) : ""}
      </p>
      {none ? (
        <NothingToShow icon={SearchX} title={t("noMatch.title")} description={unmatched} />
      ) : (
        <div
          ref={list}
          role="tree"
          tabIndex={0}
          aria-label={label}
          aria-multiselectable
          aria-activedescendant={
            active && at >= from && at < to ? `${id}-${active.node.at}` : undefined
          }
          aria-keyshortcuts={shortcuts}
          onPointerLeave={onLeave}
          onScroll={(event) => {
            const { scrollTop, clientHeight } = event.currentTarget;
            setView({ top: scrollTop, height: clientHeight || UNMEASURED });
          }}
          onKeyDown={(event) => {
            if (!active || !answer(event, active)) return;
            event.preventDefault();
            // The board listens on the window: an arrow here moves nothing over there.
            event.nativeEvent.stopImmediatePropagation();
          }}
          className="group/layers -mx-2 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 outline-none"
        >
          <div style={{ height: rows.length * ROW_HEIGHT, paddingTop: from * ROW_HEIGHT }}>
            {rows
              .slice(from, to)
              .map((row) => children(row, { id: `${id}-${row.node.at}`, active: row === active }))}
          </div>
        </div>
      )}
    </>
  );
}
