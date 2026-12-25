"use client";

import {
  ArrowDownIcon,
  ArrowLeftToLineIcon,
  ArrowRightToLineIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronsUpDownIcon,
  EyeOffIcon,
  PinOffIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { Column } from "./data-table";

export type PinSide = "start" | "end" | false;

/** What a column's menu may do to it: absent where the table keeps no view. */
export interface ColumnView {
  pinned: PinSide;
  canHide: boolean;
  hide: () => void;
  pin: (side: PinSide) => void;
}

/**
 * A sortable column's header: the column's name and the arrow of its
 * direction. In a `th`, `aria-sort` says the direction; on a phone, with no
 * header around it, the button says it itself (`sayDirection`).
 */
export function SortButton<Row>({
  column,
  sayDirection = false,
}: {
  column: Column<Row>;
  sayDirection?: boolean;
}) {
  const t = useTranslations("common.table");
  const direction = column.sort?.direction;
  const Arrow =
    direction === "ascending"
      ? ArrowUpIcon
      : direction === "descending"
        ? ArrowDownIcon
        : ChevronsUpDownIcon;
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        "px-2 type-caption font-medium text-muted-foreground hover:text-foreground",
        !sayDirection && (column.numeric ? "-me-2" : "-ms-2"),
      )}
      onClick={() => column.sort?.onSort()}
    >
      {sayDirection && <span className="sr-only">{t("sortBy")} </span>}
      {column.header}
      {sayDirection && direction && (
        <span className="sr-only">
          , {t(direction === "ascending" ? "sortedAscending" : "sortedDescending")}
        </span>
      )}
      <Arrow aria-hidden className={cn(!direction && "text-muted-foreground")} />
    </Button>
  );
}

/**
 * A column's header in its `th`: its name, or its sort button, the count of
 * its active filter, and its menu, a separate button named after the
 * column, which sorts it either way, hides it and pins it to a side.
 */
export function ColumnHeader<Row>({ column, view }: { column: Column<Row>; view?: ColumnView }) {
  const t = useTranslations("common.table");
  const filtered = column.filter?.value !== undefined;
  return (
    <div className={cn("flex items-center gap-1", column.numeric && "justify-end")}>
      {column.sort ? (
        <SortButton column={column} />
      ) : (
        <span className="type-caption font-medium">{column.header}</span>
      )}
      {filtered && (
        <span className="inline-flex size-5 items-center justify-center rounded-full bg-selected type-caption">
          1
        </span>
      )}
      {view && (
        <DropdownMenu>
          <Hint label={t("columnOptions", { name: column.header })}>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="text-muted-foreground data-popup-open:text-foreground"
                />
              }
            >
              <ChevronDownIcon />
            </DropdownMenuTrigger>
          </Hint>
          <DropdownMenuContent align={column.numeric ? "end" : "start"} className="w-auto">
            {column.sort && (
              <DropdownMenuGroup>
                <DropdownMenuItem
                  disabled={column.sort.direction === "ascending"}
                  onSelect={() => column.sort?.onSort("ascending")}
                >
                  <ArrowUpIcon /> {t("sortAscending")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={column.sort.direction === "descending"}
                  onSelect={() => column.sort?.onSort("descending")}
                >
                  <ArrowDownIcon /> {t("sortDescending")}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            )}
            <DropdownMenuGroup>
              {view.pinned !== "start" && (
                <DropdownMenuItem onSelect={() => view.pin("start")}>
                  <ArrowLeftToLineIcon /> {t("pinStart")}
                </DropdownMenuItem>
              )}
              {view.pinned !== "end" && (
                <DropdownMenuItem onSelect={() => view.pin("end")}>
                  <ArrowRightToLineIcon /> {t("pinEnd")}
                </DropdownMenuItem>
              )}
              {view.pinned && (
                <DropdownMenuItem onSelect={() => view.pin(false)}>
                  <PinOffIcon /> {t("unpin")}
                </DropdownMenuItem>
              )}
              {view.canHide && (
                <DropdownMenuItem onSelect={view.hide}>
                  <EyeOffIcon /> {t("hide")}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
