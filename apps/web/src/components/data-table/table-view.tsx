"use client";

import {
  type ColumnPinningState,
  type ColumnVisibilityState,
  columnPinningFeature,
  columnVisibilityFeature,
  tableFeatures,
  type Updater,
  useTable,
} from "@tanstack/react-table";
import { useMemo } from "react";
import { NO_VIEW, type TableView, useListPreferences } from "@/stores/list-preferences";
import type { ColumnView, PinSide } from "./column-header";
import type { Column, DataTableProps } from "./data-table";
import { columnId, DataTableFrame, type TableViewModel } from "./data-table-frame";
import { ViewOptions } from "./view-options";

/**
 * TanStack Table's engine, its view alone: which columns show and which are
 * pinned. The rows, their order and their filters are the API's, read from
 * the URL, so no row model of TanStack's sorts, filters or pages them.
 */
const features = tableFeatures({ columnVisibilityFeature, columnPinningFeature });

/** The engine models no row: the rows are drawn from the caller's list as they come. */
const NO_ROWS: never[] = [];

const apply = <T,>(updater: Updater<T>, current: T): T =>
  typeof updater === "function" ? (updater as (old: T) => T)(current) : updater;

/**
 * A table that keeps its view (after tablecn, MIT, Copyright (c) 2024 Sadman
 * Sakib): its columns hidden and pinned, per table id, and the density, in
 * `list-preferences`, a column the store names that the table no longer has
 * dropped, the first never hidden. Loaded by `DataTable` for a table given an
 * `id` alone, so a table that keeps no view never loads the engine.
 */
export function ViewedDataTable<Row>(props: DataTableProps<Row> & { id: string }) {
  const { id, columns } = props;
  const ids = columns.map(columnId);
  const signature = ids.join("\n");
  const stored = useListPreferences((state) => (id ? state.tables[id] : undefined)) ?? NO_VIEW;
  const preferredCompact = useListPreferences((state) => state.compact);
  const setCompact = useListPreferences((state) => state.setCompact);
  const setTable = useListPreferences((state) => state.setTable);
  // A column the store names that the table no longer has is dropped, and
  // the first, the row's title, is never hidden.
  const known = (column: string) => ids.includes(column);
  const kept: TableView = {
    hidden: stored.hidden.filter((column) => known(column) && column !== ids[0]),
    start: stored.start.filter(known),
    end: stored.end.filter((column) => known(column) && !stored.start.includes(column)),
  };
  const columnVisibility: ColumnVisibilityState = Object.fromEntries(
    kept.hidden.map((column) => [column, false]),
  );
  const columnPinning: ColumnPinningState = { start: [...kept.start], end: [...kept.end] };
  const definitions = useMemo(
    () => signature.split("\n").map((column, index) => ({ id: column, enableHiding: index > 0 })),
    [signature],
  );
  const table = useTable({
    features,
    columns: definitions,
    data: NO_ROWS,
    state: { columnVisibility, columnPinning },
    onColumnVisibilityChange: (updater) => {
      if (!id) return;
      const next = apply(updater, columnVisibility);
      setTable(id, {
        ...kept,
        hidden: Object.keys(next).filter((column) => next[column] === false),
      });
    },
    onColumnPinningChange: (updater) => {
      if (!id) return;
      const next = apply(updater, columnPinning);
      setTable(id, { ...kept, start: next.start ?? [], end: next.end ?? [] });
    },
  });
  const engine = (column: Column<Row>) => table.getColumn(columnId(column));
  const shown = columns.filter((column) => engine(column)?.getIsVisible() ?? true);
  const pinOf = (column: Column<Row>): PinSide =>
    id ? (engine(column)?.getIsPinned() ?? false) : false;
  const columnView = (column: Column<Row>): ColumnView | undefined => {
    const own = engine(column);
    if (!id || !own) return undefined;
    return {
      pinned: own.getIsPinned(),
      canHide: own.getCanHide(),
      hide: () => own.toggleVisibility(false),
      pin: (side) => own.pin(side),
    };
  };

  const hideable = columns.slice(1).map((column) => ({
    id: columnId(column),
    header: column.header,
    visible: engine(column)?.getIsVisible() ?? true,
    toggle: () => engine(column)?.toggleVisibility(),
  }));
  const view: TableViewModel<Row> = {
    shown,
    pinOf,
    columnView,
    compact: preferredCompact,
    options: <ViewOptions columns={hideable} compact={preferredCompact} onCompact={setCompact} />,
  };
  return <DataTableFrame {...props} view={view} />;
}
