"use client";

import type { PageDTO } from "@app/types/modules/boards/dto";
import type { ScreenTreeNodeDTO } from "@app/types/modules/screens/dto";
import { ArrowLeft, Shapes } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type DragEvent,
  type KeyboardEvent,
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
} from "react";
import { NothingToShow, QueryState } from "@/components/query-state";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { LayerList, useLayerTree } from "./layer-list";
import { KIND_ICONS, LayerLine } from "./layer-row";
import {
  type ElementPick,
  holdsOthers,
  type LayerRow,
  mayGo,
  rowAt,
  type Where,
} from "./layer-rows";
import type { PageElements } from "./page-elements";
import { PAGE_ICONS, type PageLayer, pageLayersOf } from "./page-layers";
import type { ElementEdits } from "./use-element-edits";
import { type Layers, useLayers } from "./use-layers";

/** The whole page, its lines selecting what they name on the board. */
export interface PageLines {
  page: Pick<PageDTO, "id" | "name" | "nodes" | "screens">;
  selection: readonly string[];
  /** Selected and brought into view; none, all let go. */
  onShow: (ids: readonly string[]) => void;
  onLock: (id: string, locked: boolean) => void;
}

type PageLayersProps = Omit<PageLines, "onShow"> & {
  canEdit: boolean;
  /** Whether it comes with the focus. */
  focused: boolean;
  /** `several`: chosen with a key held, more to come. */
  onShow: (ids: readonly string[], several: boolean) => void;
};

interface TabProps {
  edits: ElementEdits;
  screen: { id: string; path: string } | null;
  canEdit: boolean;
  pick: ElementPick | null;
  onPick: (pick: ElementPick | null) => void;
  elements: PageElements;
  /** The element of a line under the pointer, by its place in that version of the screen; `null`, none. */
  onHover: (sha256: string, at: number | null) => void;
  lines: PageLines;
}

/**
 * What the screen selected holds, as a tree to search, walk and arrange (BRD-55, BRD-56); and what
 * the whole page does while no screen is, several things are, or a person goes back up to it.
 */
export function LayersTab({ lines, screen, ...props }: TabProps) {
  const selected = lines.selection.join();
  const [seen, setSeen] = useState(selected);
  const [inside, setInside] = useState(selected === "" || selected === screen?.id);
  /**
   * What was selected as a person last went somewhere from here: the view that comes takes the focus
   * of the line or button gone with the other. `several`: the first of them, its lines wait for the next.
   */
  const [went, setWent] = useState<{ selected: string; several: boolean } | null>(null);
  if (selected !== seen) {
    const ours = went?.selected === selected ? went : null;
    setSeen(selected);
    setWent(ours);
    // Let go, the layers stay where they are.
    if (selected !== "") setInside(selected === screen?.id && !ours?.several);
  }
  if (props.pick && !inside) {
    setInside(true);
    setWent(null);
  }
  const focused = went?.selected === selected;
  if (!screen || !inside)
    return (
      <PageLayers
        {...lines}
        canEdit={props.canEdit}
        focused={focused}
        onShow={(ids, several) => {
          setWent({ selected: ids.join(), several });
          if (!several && ids[0] === screen?.id) setInside(true);
          lines.onShow(ids);
        }}
      />
    );
  return (
    <ScreenLayers
      {...props}
      screen={screen}
      pageName={lines.page.name}
      focused={focused}
      onLeave={() => {
        props.onPick(null);
        setInside(false);
        setWent({ selected, several: false });
      }}
    />
  );
}

/** What lies on the page, each section with what is in it. */
function PageLayers({ page, selection, onShow, onLock, canEdit, focused }: PageLayersProps) {
  const t = useTranslations("boards.board.layers");
  const [search, setSearch] = useState("");
  const kindOf = (kind: PageLayer["kind"]) => t(`kinds.${kind}`);
  const nodes = pageLayersOf(page);
  const tree = useLayerTree(nodes, search, kindOf, selection[0]);
  if (nodes.length === 0)
    return (
      <NothingToShow
        icon={Shapes}
        title={t("nothing.title")}
        description={t("nothing.description")}
      />
    );
  const picked = new Set(selection);
  const lock = ({ at, locked }: PageLayer) => onLock(at, !locked);
  const choose = ({ node }: LayerRow<PageLayer>, several: boolean) => {
    const rest = selection.filter((id) => id !== node.at);
    const next = !several ? [node.at] : picked.has(node.at) ? rest : [...selection, node.at];
    tree.choose(node.at, next[0]);
    onShow(next, several);
  };
  return (
    <>
      <SearchField label={t("searchPage")} value={search} onSearch={setSearch} />
      <LayerList
        tree={tree}
        label={t("treePage")}
        focused={focused}
        unmatched={t("noMatch.onPage")}
        shortcuts="Meta+Shift+L Control+Shift+L"
        onChoose={choose}
        onKey={(event, row) => {
          if (!isKey(event, "KeyL")) return false;
          if (canEdit) lock(row.node);
          return true;
        }}
      >
        {(row, line) => (
          <LayerLine
            {...line}
            key={row.node.at}
            row={row}
            icon={PAGE_ICONS[row.node.kind]}
            kind={kindOf(row.node.kind)}
            name={row.node.words || kindOf(row.node.kind)}
            selected={picked.has(row.node.at)}
            onToggle={() => tree.toggle(row)}
            onPick={(event) => choose(row, event.shiftKey || event.metaKey || event.ctrlKey)}
            onLock={canEdit ? () => lock(row.node) : undefined}
          />
        )}
      </LayerList>
    </>
  );
}

function ScreenLayers({
  edits,
  screen,
  canEdit,
  pick,
  onPick,
  elements,
  onHover,
  pageName,
  focused,
  onLeave,
}: Omit<TabProps, "lines" | "screen"> & {
  screen: { id: string; path: string };
  pageName: string;
  /** Whether it comes with the focus. */
  focused: boolean;
  onLeave: () => void;
}) {
  const t = useTranslations("boards.board.layers");
  const layers = useLayers(screen, { pick, onPick, onHover, edits });
  const [search, setSearch] = useState("");
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="-mx-1 max-w-full self-start text-muted-foreground"
        autoFocus={focused}
        aria-label={t("backToPage", { name: pageName })}
        onClick={onLeave}
      >
        <ArrowLeft aria-hidden />
        <span className="truncate">{pageName}</span>
      </Button>
      <SearchField label={t("search")} value={search} onSearch={setSearch} />
      {/* `QueryState` holds what it shows in an element of its own, which must pass the height on. */}
      <div className="flex min-h-0 flex-1 flex-col *:flex *:min-h-0 *:flex-1 *:flex-col *:gap-1">
        <QueryState
          query={layers.query}
          skeleton="h-64 w-full"
          error={t("loadError")}
          empty={{
            when: (tree) => tree.nodes.length === 0,
            icon: Shapes,
            title: t("empty.title"),
            description: t("empty.description"),
          }}
        >
          {(tree) => (
            <LayersTree
              key={screen.id}
              nodes={tree.nodes}
              sha256={tree.sha256}
              screenId={screen.id}
              elements={elements}
              layers={layers}
              search={search}
              canEdit={canEdit}
            />
          )}
        </QueryState>
      </div>
    </>
  );
}

/** ⌘⇧ or Ctrl+Shift with a letter, wherever the layout puts it. */
const isKey = (event: KeyboardEvent, code: "KeyH" | "KeyL") =>
  (event.metaKey || event.ctrlKey) && event.shiftKey && event.code === code;

/** Where a line dragged over another would land: its edges beside it, its middle in what holds others. */
function whereOver(event: DragEvent, node: ScreenTreeNodeDTO): Where {
  const box = event.currentTarget.getBoundingClientRect();
  const share = box.height ? (event.clientY - box.top) / box.height : 0.5;
  if (holdsOthers(node) && share > 0.25 && share < 0.75) return "inside";
  return share < 0.5 ? "before" : "after";
}

function LayersTree({
  nodes,
  sha256,
  screenId,
  elements,
  layers,
  search,
  canEdit,
}: {
  nodes: readonly ScreenTreeNodeDTO[];
  sha256: string;
  screenId: string;
  elements: PageElements;
  layers: Layers;
  search: string;
  canEdit: boolean;
}) {
  const t = useTranslations("boards.board.layers");
  const kinds = useTranslations("common.element");
  const tree = useLayerTree(nodes, search, kinds, layers.picked[0]?.at);
  const { rows, searched } = tree;
  // Each with the version it began in: another's write since moves places, and refuses it.
  const [editing, setEditing] = useState<{ node: ScreenTreeNodeDTO; sha256: string } | null>(null);
  const [dragged, setDragged] = useState<{ node: ScreenTreeNodeDTO; sha256: string } | null>(null);
  const [drop, setDrop] = useState<{ at: number; where: Where } | null>(null);

  const pointed = useSyncExternalStore(
    elements.subscribe,
    () => {
      const under = elements.hoverIn(screenId);
      return under?.sha256 === sha256 ? rowAt(rows, under.at)?.node.at : undefined;
    },
    () => undefined,
  );
  const leave = useEffectEvent(() => layers.hover(null));
  useEffect(() => () => leave(), []);

  const picked = new Set(layers.picked.map((one) => one.at));
  const choose = ({ node }: LayerRow, several: boolean) => {
    const next = !several
      ? [node]
      : picked.has(node.at)
        ? layers.picked.filter((one) => one.at !== node.at)
        : [...layers.picked, node];
    tree.choose(node.at, next[0]?.at);
    layers.choose(next);
  };
  /** Past the line before or after it under the same one, by the keys. */
  const shift = (row: LayerRow, by: -1 | 1) => {
    const beside = (row.parent?.node.children ?? nodes)[row.position - 1 + by];
    if (!beside) return;
    // The line's place changes with it: the arrows follow the pick from here.
    tree.setActiveAt(null);
    layers.move(row.node, beside, by < 0 ? "before" : "after");
  };

  /** The layers' own keys, beside those of a tree; whether one was answered. */
  const onKey = (event: KeyboardEvent, row: LayerRow): boolean => {
    if (isKey(event, "KeyH") || isKey(event, "KeyL")) {
      if (canEdit) (event.code === "KeyH" ? layers.hide : layers.lock)(row.node);
      return true;
    }
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      if (canEdit && !layers.pending && !row.frozen && !searched)
        shift(row, event.key === "ArrowUp" ? -1 : 1);
      return true;
    }
    if (event.key !== "F2" || event.altKey || event.metaKey || event.ctrlKey) return false;
    if (canEdit) setEditing({ node: row.node, sha256 });
    return true;
  };

  const settle = () => {
    setDragged(null);
    setDrop(null);
  };
  return (
    <LayerList
      tree={tree}
      label={t("tree")}
      unmatched={t("noMatch.description")}
      shortcuts="F2 Alt+ArrowUp Alt+ArrowDown Meta+Shift+H Meta+Shift+L Control+Shift+H Control+Shift+L"
      onChoose={choose}
      onKey={onKey}
      onLeave={() => layers.hover(null)}
    >
      {(row, line) => {
        const { node } = row;
        const goes = canEdit && !row.frozen && !searched && editing?.node.at !== node.at;
        const lands = dragged !== null && !row.frozen && mayGo(dragged.node, node);
        return (
          <LayerLine
            {...line}
            key={node.at}
            row={row}
            icon={KIND_ICONS[node.kind]}
            kind={kinds(node.kind)}
            name={layers.nameOf(node)}
            selected={picked.has(node.at)}
            pointed={node.at === pointed}
            onPoint={() => layers.hover(node)}
            drop={drop?.at === node.at ? drop.where : null}
            onToggle={() => tree.toggle(row)}
            onPick={(event) => choose(row, event.shiftKey || event.metaKey || event.ctrlKey)}
            onRename={canEdit ? () => setEditing({ node, sha256 }) : undefined}
            renamed={
              editing?.node.at === node.at
                ? (name) => {
                    setEditing(null);
                    layers.rename(editing.node, name, editing.sha256);
                  }
                : undefined
            }
            onHide={canEdit ? () => layers.hide(node) : undefined}
            onLock={canEdit ? () => layers.lock(node) : undefined}
            drag={{
              draggable: goes,
              onDragStart: (event) => {
                event.dataTransfer.effectAllowed = "move";
                setDragged({ node, sha256 });
              },
              onDragOver: (event) => {
                if (!lands) return setDrop(null);
                event.preventDefault();
                const where = whereOver(event, node);
                if (drop?.at !== node.at || drop.where !== where) setDrop({ at: node.at, where });
              },
              onDragEnd: settle,
              onDrop: (event) => {
                event.preventDefault();
                if (lands && dragged) {
                  tree.setActiveAt(null);
                  layers.move(dragged.node, node, whereOver(event, node), dragged.sha256);
                }
                settle();
              },
            }}
          />
        );
      }}
    </LayerList>
  );
}
