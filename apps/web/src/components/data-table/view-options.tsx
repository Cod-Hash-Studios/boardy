"use client";

import { Settings2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * The table's view, a computer's alone: which columns show, as checkbox
 * entries kept open while several are ticked, and the rows' density, a
 * radio group of two. The first column, the row's title, always shows.
 */
export function ViewOptions({
  columns,
  compact,
  onCompact,
  className,
}: {
  columns: readonly { id: string; header: string; visible: boolean; toggle: () => void }[];
  compact: boolean;
  onCompact: (compact: boolean) => void;
  className?: string;
}) {
  const t = useTranslations("common.table");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className={className} />}>
        <Settings2Icon aria-hidden /> {t("view")}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-56">
        {columns.length > 0 && (
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("columns")}</DropdownMenuLabel>
            {columns.map((column) => (
              <DropdownMenuCheckboxItem
                key={column.id}
                checked={column.visible}
                onCheckedChange={column.toggle}
                closeOnClick={false}
              >
                {column.header}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuGroup>
        )}
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("density")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={compact ? "compact" : "comfortable"}
            onValueChange={(value) => onCompact(value === "compact")}
          >
            <DropdownMenuRadioItem value="comfortable">{t("comfortable")}</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="compact">{t("compact")}</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
