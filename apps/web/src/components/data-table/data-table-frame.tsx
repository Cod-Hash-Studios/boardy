"use client";

import { useTranslations } from "next-intl";
import {
  Fragment,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  ViewTransition,
} from "react";
import { LiveRegion } from "@/components/live-region";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRemovalFocus } from "@/hooks/use-removal-focus";
import { cn } from "@/lib/utils";
import { ColumnHeader, type ColumnView, type PinSide, SortButton } from "./column-header";
import type { Column, DataTableProps } from "./data-table";
import { FilterButton, FilterChips } from "./filter";
import { RowActions } from "./row-actions";

export const columnId = <Row,>(column: Column<Row>) => column.id ?? column.header;

const SELECT = "__select";
const ACTIONS = "__actions";

/**
 * What the table shows of its columns: all, unpinned, at the caller's
 * density, for a table that keeps no view; what `ViewedDataTable` reads from
 * its engine and the store otherwise, with the view's menu.
 */
export interface TableViewModel<Row> {
  shown: readonly Column<Row>[];
  pinOf: (column: Column<Row>) => PinSide;
  columnView: (column: Column<Row>) => ColumnView | undefined;
  compact: boolean;
  /** The view's menu, in the toolbar. */
  options?: ReactNode;
}

/** The view of a table that keeps none: every column, none pinned, no menu. */
export function plainView<Row>(
  columns: readonly Column<Row>[],
  compact: boolean,
): TableViewModel<Row> {
  return { shown: columns, pinOf: () => false, columnView: () => undefined, compact };
}

/** The table drawn from its view: the toolbar, the bulk bar, the rows and the phone's cards. */
export function DataTableFrame<Row>({
  label,
  rows,
  rowKey,
  rowName,
  columns,
  actions,
  rowBusy,
  selection,
  bulkActions,
  toolbar,
  clearFilters,
  empty,
  inCard = false,
  cardTitleTransition,
  view,
}: Omit<DataTableProps<Row>, "id" | "dense"> & { view: TableViewModel<Row> }) {
  const t = useTranslations("common.table");
  const removal = useRemovalFocus();
  const stuck = useStuck();
  const tableRef = useRef<HTMLTableElement>(null);

  const { shown, pinOf, columnView, compact } = view;
  // The columns in the DOM's order, each with the side it is pinned to: the
  // selection's column holds the start while a column is pinned there, the
  // actions' the end.
  const anyStart = shown.some((column) => pinOf(column) === "start");
  const anyEnd = shown.some((column) => pinOf(column) === "end");
  const order: { id: string; pin: PinSide }[] = [
    ...(selection ? [{ id: SELECT, pin: (anyStart ? "start" : false) as PinSide }] : []),
    ...shown.map((column) => ({ id: columnId(column), pin: pinOf(column) })),
    ...(actions ? [{ id: ACTIONS, pin: (anyEnd ? "end" : false) as PinSide }] : []),
  ];
  const frame = usePinnedFrame(
    tableRef,
    order.map((column) => `${column.id}:${column.pin}`).join("\n"),
  );
  const lastStart = order.filter((column) => column.pin === "start").at(-1)?.id;
  const firstEnd = order.find((column) => column.pin === "end")?.id;
  const pinned = (key: string, className?: string) => {
    const side = order.find((column) => column.id === key)?.pin;
    if (!side) return { "data-column": key, className };
    const offset = frame.offsets[key] ?? 0;
    return {
      "data-column": key,
      "data-pinned": side,
      // A position measured, no colour: `style-src-attr` allows it.
      style: side === "start" ? { insetInlineStart: offset } : { insetInlineEnd: offset },
      className: cn(
        className,
        "pinned-cell",
        key === lastStart && frame.scrolled.start && "pinned-edge-start",
        key === firstEnd && frame.scrolled.end && "pinned-edge-end",
      ),
    };
  };

  const [title, ...rest] = columns;
  const count = selection?.selected.length ?? 0;
  const all = selection
    ? count === 0
      ? false
      : count === selection.selectable.size
        ? true
        : "indeterminate"
    : false;
  const selectAll = selection && selection.selectable.size > 0 && (
    <Checkbox
      aria-label={t("selectAll")}
      checked={all}
      onCheckedChange={() => selection.toggleAll()}
    />
  );
  // The same control on a phone, named by the visible text its label holds.
  const selectAllId = useId();
  const phoneSelectAll = selection && selection.selectable.size > 0 && (
    <Checkbox id={selectAllId} checked={all} onCheckedChange={() => selection.toggleAll()} />
  );
  const select = (row: Row) => {
    const key = rowKey(row);
    if (!selection) return null;
    // A row no bulk action may take keeps the checkbox's place, so its title
    // starts where the others' do.
    if (!selection.selectable.has(key)) return <span aria-hidden className="size-4 shrink-0" />;
    return (
      <Checkbox
        aria-label={t("select", { name: rowName(row) })}
        checked={selection.selected.includes(key)}
        onCheckedChange={() => selection.toggle(key)}
      />
    );
  };
  const menu = (row: Row) => {
    const offered = actions?.(row) ?? [];
    return offered.length > 0 ? (
      <RowActions name={rowName(row)} actions={offered} busy={rowBusy?.(row) ?? false} />
    ) : null;
  };
  const state = (row: Row) => (selection?.selected.includes(rowKey(row)) ? "selected" : undefined);
  // A row the rows before did not hold fades in (`globals.css`); the rows of
  // the first render are the page, and a row moved by a sort stands still.
  // The rows before are state, set while rendering when the rows change, as
  // React keeps information from previous renders, never a ref read in render.
  const keys = rows.map(rowKey).join("\n");
  const [seen, setSeen] = useState<{ keys: string; before: ReadonlySet<string> | null }>({
    keys,
    before: null,
  });
  if (seen.keys !== keys) setSeen({ keys, before: new Set(seen.keys.split("\n")) });
  const entering = (row: Row) =>
    (seen.before !== null && !seen.before.has(rowKey(row))) || undefined;

  const filters = columns.flatMap((column) =>
    column.filter ? [{ name: column.header, filter: column.filter }] : [],
  );
  const chips = filters.flatMap(({ name, filter }) => {
    const chosen = filter.options.find((option) => option.value === filter.value);
    return chosen ? [{ name, label: chosen.label, clear: () => filter.onChange(undefined) }] : [];
  });
  // The row's height is the preset's density (`--size-row`); the cells pad a taller content.
  const cellY = compact ? "py-1" : "py-2";
  const rowHeight = compact ? "h-(--size-row-compact)" : "h-(--size-row)";
  // A table wider than its frame scrolls in it, both ways, the frame no
  // higher than the viewport under the app's header, its header held at the
  // frame's top: a scroll container in one direction is one in both, and a
  // header held under the page's would float over the rows inside it.
  const sticky = !frame.overflows;

  return (
    <div
      {...removal}
      data-surface={inCard ? "card" : undefined}
      className={cn(removal.className, "flex flex-col gap-(--spacing-stack)")}
    >
      {(toolbar || filters.length > 0 || view.options) && (
        <div className="flex flex-wrap items-center gap-(--spacing-field)">
          {toolbar}
          {filters.map(({ name, filter }) => (
            <FilterButton key={name} name={name} filter={filter} />
          ))}
          <FilterChips active={chips} clearAll={clearFilters} />
          {/* A computer's alone: a phone shows every column, none pinned. */}
          {view.options && <div className="ms-auto max-md:hidden">{view.options}</div>}
        </div>
      )}

      {selection && (
        <>
          {/* Mounted before the count it says, and kept. */}
          <LiveRegion className="sr-only">{count > 0 ? t("selected", { count }) : ""}</LiveRegion>
          {count > 0 && (
            <div className="flex flex-wrap items-center gap-(--spacing-field) rounded-control bg-selected px-3 py-2">
              <span className="me-auto type-body-strong">{t("selected", { count })}</span>
              {bulkActions}
              <Button variant="ghost" size="sm" onClick={selection.clear}>
                {t("clearSelection")}
              </Button>
            </div>
          )}
        </>
      )}

      {rows.length === 0 && empty ? (
        empty
      ) : (
        <>
          <div ref={stuck.edge} aria-hidden className="h-0" />
          <Table
            ref={tableRef}
            label={label}
            scroll={!sticky}
            frameClassName={cn(!sticky && "max-h-(--size-table-frame) overflow-auto")}
            className="max-md:hidden"
          >
            {/* Held under the app's header, and the page's banner when one shows, as
              the page scrolls, raised only while rows pass under it (`useStuck()`), `--size-table-header`
              high, which the document's scroll padding then keeps clear too; in the
              surface it sits on, a card's inside one, which clips nothing. */}
            <TableHeader
              ref={stuck.bar}
              data-sticky-header={sticky ? "" : undefined}
              data-stuck={(sticky ? stuck.on : frame.scrolled.top) || undefined}
              className={cn(
                "z-10 bg-background group-data-[slot=card]/card:bg-card data-stuck:shadow-raised [&_th]:h-(--size-table-header)",
                inCard && "bg-card",
                sticky ? "sticky top-(--sticky-under-header)" : "sticky top-0",
              )}
            >
              <TableRow className="hover:bg-transparent">
                {selection && <TableHead {...pinned(SELECT, "w-8")}>{selectAll}</TableHead>}
                {shown.map((column) => (
                  <TableHead
                    key={columnId(column)}
                    scope="col"
                    // Named by the column alone: its menu's button, named
                    // after it too, would say it twice.
                    aria-label={column.header}
                    aria-sort={column.sort?.direction}
                    {...pinned(columnId(column), cn(column.numeric && "text-end"))}
                  >
                    <ColumnHeader column={column} view={columnView(column)} />
                  </TableHead>
                ))}
                {actions && (
                  <TableHead {...pinned(ACTIONS)}>
                    <span className="sr-only">{t("actions")}</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow
                  key={rowKey(row)}
                  className={rowHeight}
                  data-state={state(row)}
                  data-entering={entering(row)}
                >
                  {selection && <TableCell {...pinned(SELECT, cellY)}>{select(row)}</TableCell>}
                  {shown.map((column) => (
                    <TableCell
                      key={columnId(column)}
                      {...pinned(
                        columnId(column),
                        cn(
                          cellY,
                          column === title && "whitespace-normal",
                          column.numeric && "text-end tabular-nums",
                        ),
                      )}
                    >
                      {column.cell(row)}
                    </TableCell>
                  ))}
                  {actions && (
                    <TableCell {...pinned(ACTIONS, cn("text-end", cellY))}>{menu(row)}</TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="flex flex-col gap-(--spacing-field) md:hidden">
            {(selectAll || columns.some((column) => column.sort)) && (
              <div className="flex flex-wrap items-center gap-(--spacing-field)">
                {/* On a phone no header names it: its label is written beside it. */}
                {selectAll && (
                  <div className="flex items-center gap-2">
                    {phoneSelectAll}
                    <Label htmlFor={selectAllId}>{t("selectAll")}</Label>
                  </div>
                )}
                {columns.map((column) =>
                  column.sort ? (
                    <SortButton key={columnId(column)} column={column} sayDirection />
                  ) : null,
                )}
              </div>
            )}
            <ul
              aria-label={label}
              className={cn("flex flex-col", inCard ? "gap-1" : "gap-(--spacing-field)")}
            >
              {rows.map((row) => (
                <li
                  key={rowKey(row)}
                  data-state={state(row)}
                  data-entering={entering(row)}
                  className={cn(
                    "flex flex-col gap-(--spacing-field) data-[state=selected]:bg-selected",
                    inCard
                      ? cn(
                          "rounded-control bg-muted-tint px-3",
                          compact ? "py-2" : "py-(--spacing-card)",
                        )
                      : cn(
                          "rounded-control bg-card",
                          compact ? "px-(--spacing-card) py-2" : "p-(--spacing-card)",
                        ),
                  )}
                >
                  <div className="flex items-start gap-(--spacing-field)">
                    {select(row)}
                    <div className="min-w-0 flex-1">
                      {cardTitleTransition ? (
                        <ViewTransition
                          name={cardTitleTransition(row)}
                          share="morph"
                          default="none"
                        >
                          <div>{title.cell(row)}</div>
                        </ViewTransition>
                      ) : (
                        title.cell(row)
                      )}
                    </div>
                    {menu(row)}
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-(--spacing-stack) gap-y-1 type-body">
                    {rest.map((column) => (
                      <Fragment key={columnId(column)}>
                        <dt className="text-muted-foreground">{column.header}</dt>
                        <dd className={cn(column.numeric && "tabular-nums")}>{column.cell(row)}</dd>
                      </Fragment>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Where each pinned column sticks, measured from the header's cells in the
 * DOM's order — the start's from the left, the end's from the right — and
 * whether the table is wider than its frame, and scrolled from either side,
 * which casts the pinned edge's shadow. Measured again as the table or its
 * frame resizes, a column is hidden or pinned, or the frame scrolls.
 */
function usePinnedFrame(table: RefObject<HTMLTableElement | null>, layout: string) {
  const [offsets, setOffsets] = useState<Readonly<Record<string, number>>>({});
  const [overflows, setOverflows] = useState(false);
  const [scrolledStart, setScrolledStart] = useState(false);
  const [scrolledEnd, setScrolledEnd] = useState(false);
  const [scrolledTop, setScrolledTop] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again as the columns change.
  useLayoutEffect(() => {
    const element = table.current;
    const container = element?.parentElement;
    if (!element || !container) return;
    const measure = () => {
      const heads = Array.from(element.querySelectorAll<HTMLElement>("thead th[data-pinned]"));
      const next: Record<string, number> = {};
      let left = 0;
      for (const head of heads)
        if (head.dataset.pinned === "start" && head.dataset.column) {
          next[head.dataset.column] = left;
          left += head.getBoundingClientRect().width;
        }
      let right = 0;
      for (const head of heads.reverse())
        if (head.dataset.pinned === "end" && head.dataset.column) {
          next[head.dataset.column] = right;
          right += head.getBoundingClientRect().width;
        }
      setOffsets((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
      );
      setOverflows(element.offsetWidth > container.clientWidth + 1);
      // Its distance from the start, whichever way the language writes: a
      // right-to-left frame counts its `scrollLeft` down from 0.
      const fromStart = Math.abs(container.scrollLeft);
      setScrolledStart(fromStart > 0);
      setScrolledEnd(fromStart + container.clientWidth < container.scrollWidth - 1);
      setScrolledTop(container.scrollTop > 0);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(container);
    container.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      container.removeEventListener("scroll", measure);
    };
  }, [layout]);
  return {
    offsets,
    overflows,
    scrolled: { start: scrolledStart, end: scrolledEnd, top: scrolledTop },
  };
}

/**
 * Whether a sticky header has rows passing under it: an edge of no height
 * just above the table leaves the band its header sticks in (its computed
 * `top`, under the app's header and the page's banner) as the page scrolls.
 * The header draws its elevation then alone (`data-stuck:shadow-raised`): at
 * rest a shadow on a bar of the page's fill reads as a rule.
 */
function useStuck() {
  const edge = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLTableSectionElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const at = edge.current;
    const header = bar.current;
    if (!at || !header) return;
    const top = Number.parseFloat(getComputedStyle(header).top) || 0;
    const observer = new IntersectionObserver(
      ([entry]) => setOn(!!entry && !entry.isIntersecting && entry.boundingClientRect.top < top),
      { rootMargin: `-${top}px 0px 0px 0px` },
    );
    observer.observe(at);
    return () => observer.disconnect();
  }, []);
  return { edge, bar, on };
}
