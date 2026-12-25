"use client";

import dynamic from "next/dynamic";
import { type ReactNode, useState } from "react";
import { DataTableFrame, plainView } from "./data-table-frame";
import type { RowAction } from "./row-actions";

/** How a column is sorted, as `aria-sort` names it; `undefined` while it is not. */
export type SortDirection = "ascending" | "descending" | undefined;

/**
 * A column's filter, offered only where the API filters by it (its params
 * reader): its values, the one chosen, read from the URL, and what choosing
 * writes there, `undefined` turning it off.
 */
export interface ColumnFilter {
  options: readonly { value: string; label: string }[];
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}

export interface Column<Row> {
  /** What the table's view stores it by; its header when absent. */
  id?: string;
  /** The column's header, and the name of its value on a phone's card. */
  header: string;
  cell: (row: Row) => ReactNode;
  /** A figure — a count, an amount, a date — right-aligned, its digits tabular. */
  numeric?: boolean;
  /**
   * A column the list sorts by: its direction, read from the URL, and what
   * sorting does, toward the direction named, or the other way when none is.
   */
  sort?: { direction: SortDirection; onSort: (to?: "ascending" | "descending") => void };
  filter?: ColumnFilter;
}

/**
 * Which rows are selected: component state, the rows' ids, held to those of
 * `selectable` — the rows shown that a bulk action may act on — so a row gone
 * from the list, deleted or filtered out, is no longer counted.
 */
export function useSelection(selectable: readonly string[]) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set());
  const selected = selectable.filter((id) => chosen.has(id));
  return {
    selectable: new Set(selectable),
    selected,
    toggle: (id: string) =>
      setChosen((previous) => {
        const next = new Set(previous);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    toggleAll: () =>
      setChosen(selected.length === selectable.length ? new Set() : new Set(selectable)),
    clear: () => setChosen(new Set()),
  };
}

export type Selection = ReturnType<typeof useSelection>;

/** A table's props: its rows and columns, and what a person does with them. */
export interface DataTableProps<Row> {
  /** The table's stable id, by which its view is kept; without one it keeps none. */
  id?: string;
  /** The table's caption and the list's name. */
  label: string;
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  /** What names a row in its checkbox's and its menu's labels. */
  rowName: (row: Row) => string;
  /** The first column is the row's title, on the card too, never hidden. */
  columns: readonly [Column<Row>, ...Column<Row>[]];
  /**
   * The name a phone's card's title shares with the screen it opens, whose
   * title a view transition flies it to (`<ViewTransition name>`); the card
   * alone carries it, the table's row, hidden on a phone, sharing none.
   */
  cardTitleTransition?: (row: Row) => string;
  /** A row's actions, or none for a row the person may not act on. */
  actions?: (row: Row) => readonly RowAction[];
  /** Whether a row has a write in flight, which its menu's button says. */
  rowBusy?: (row: Row) => boolean;
  selection?: Selection;
  /** The actions on the selected rows, shown while there are some. */
  bulkActions?: ReactNode;
  /** The caller's controls, first in the toolbar: a search, a choice of view. */
  toolbar?: ReactNode;
  /** Every filter off in one change of the URL, offered once two are on. */
  clearFilters?: () => void;
  /** What shows in the table's place while there is no row. */
  empty?: ReactNode;
  /** Denser rows, for a table that keeps no view; one with an `id` reads the preference. */
  dense?: boolean;
  /**
   * The table sits inside a `Card`, which the caller knows: on a phone its
   * rows are divided by a line, not cards of their own.
   */
  inCard?: boolean;
}

/** The table that keeps a view, its engine loaded only by a table given an `id`. */
const ViewedDataTable = dynamic(() => import("./table-view").then((m) => m.ViewedDataTable));

/**
 * The table pattern of a list a person reads and acts on (APG's Table, not
 * its Grid), on the kit's `Table`, its view kept by TanStack Table (after
 * tablecn, MIT, Copyright (c) 2024 Sadman Sakib): headers that sort, each a
 * button in its `th`, which carries `aria-sort`, beside the column's menu —
 * sorted either way, hidden, pinned to a side; a toolbar of the caller's
 * controls, a filter per column the API filters by, the active filters as
 * chips, and the view's menu — the columns shown, the rows' density; a
 * selection column whose header selects every row, mixed while some are;
 * the bulk actions above the rows while a row is selected, the count said by
 * a polite status; each row's actions in a menu; a header that stays in view
 * as the page scrolls; figures right-aligned. Below `md`, the same rows as a
 * list of cards, each value named by its column, the sorts, the filters and
 * "select all" above them; inside a `Card` (`inCard`), as rows divided by a
 * line, since a card in a card draws two edges for one surface. A row that
 * cannot be selected keeps its checkbox's slot, empty, so the titles line up.
 *
 * A table given an `id` keeps its view in `list-preferences`: the columns
 * hidden and pinned, per table, and the density; a column the store names
 * that the table no longer has is dropped. A hidden column is absent from
 * the table, not hidden by CSS; a pinned column keeps its place in the DOM,
 * so the reading order never follows the pinning, and sticks to its side as
 * a table wider than its frame scrolls under it.
 *
 * It holds the focus a removal would drop (`useRemovalFocus()`): a row's
 * control that leaves with its row, the bulk actions that leave with the
 * selection, a column hidden from its own menu, give it to the table rather
 * than to `<body>`.
 *
 * What it shows is the caller's: the sort and the filters live in the URL,
 * the selection in `useSelection()`, the rows in the query, so paging — `ShowMore`, or pages — stays
 * below it.
 */
export function DataTable<Row>(props: DataTableProps<Row>) {
  if (props.id) return <ViewedDataTable {...(props as DataTableProps<unknown>)} id={props.id} />;
  return <DataTableFrame {...props} view={plainView(props.columns, props.dense ?? false)} />;
}
