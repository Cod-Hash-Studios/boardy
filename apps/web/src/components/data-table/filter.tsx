"use client";

import { ChevronDownIcon, XIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIsPhone } from "@/hooks/use-is-phone";
import type { ColumnFilter } from "./data-table";

/** The phone's choice of a value, Base UI's drawer, loaded as it is first asked. */
const FilterSheet = dynamic(() => import("./filter-sheet").then((m) => m.FilterSheet), {
  ssr: false,
});

/** Every value, the filter off: the radio group's first entry. */
const ANY = "";

/**
 * A column's filter: a button naming the column and its value, and its values, one
 * chosen at a time as the API filters by one: a menu's radio group on a
 * computer, a bottom sheet's on a phone, its drawer loaded on first use.
 * Choosing writes the URL through the caller's `onChange`.
 */
export function FilterButton({ name, filter }: { name: string; filter: ColumnFilter }) {
  const t = useTranslations("common.table");
  const phone = useIsPhone();
  const button = useRef<HTMLButtonElement>(null);
  const [asked, setAsked] = useState(false);
  const [open, setOpen] = useState(false);
  const value = filter.value ?? ANY;
  const choose = (next: string) => filter.onChange(next === ANY ? undefined : next);
  const trigger = (
    <>
      {t("chip", {
        name,
        value: filter.options.find((option) => option.value === value)?.label ?? t("anyValue"),
      })}
      <ChevronDownIcon aria-hidden className="text-muted-foreground" />
    </>
  );

  if (phone)
    return (
      <>
        <Button
          ref={button}
          variant="outline"
          size="sm"
          aria-haspopup="dialog"
          onClick={() => {
            setAsked(true);
            setOpen(true);
          }}
        >
          {trigger}
        </Button>
        {asked && (
          <FilterSheet
            open={open}
            onOpenChange={setOpen}
            anchor={button}
            title={name}
            options={[{ value: ANY, label: t("anyValue") }, ...filter.options]}
            value={value}
            onChoose={(next) => {
              choose(next);
              setOpen(false);
            }}
          />
        )}
      </>
    );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
        {trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-56">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => choose(String(next))}>
          <DropdownMenuRadioItem value={ANY}>{t("anyValue")}</DropdownMenuRadioItem>
          {filter.options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The active filters, each a chip naming its column and value, a button
 * that removes it, and "Clear the filters" once two are on.
 */
export function FilterChips({
  active,
  clearAll,
}: {
  active: readonly { name: string; label: string; clear: () => void }[];
  /** Every filter off in one change of the URL, which one change per chip would not be. */
  clearAll?: () => void;
}) {
  const t = useTranslations("common.table");
  if (active.length === 0) return null;
  return (
    <>
      {active.map((chip) => (
        <Button
          key={chip.name}
          variant="secondary"
          size="sm"
          aria-label={t("removeFilter", { name: chip.name, value: chip.label })}
          onClick={chip.clear}
        >
          {t("chip", { name: chip.name, value: chip.label })}
          <XIcon aria-hidden />
        </Button>
      ))}
      {active.length > 1 && clearAll && (
        <Button variant="ghost" size="sm" onClick={clearAll}>
          {t("clearFilters")}
        </Button>
      )}
    </>
  );
}
