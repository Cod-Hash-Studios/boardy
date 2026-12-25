"use client";

import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A table with its name, required: a screen reader lists a page's tables by
 * name, and the heading of the card around one does not name it. Rendered as
 * a visually hidden `<caption>`, the table's own naming element.
 *
 * `scroll={false}` drops the container's horizontal scroll, which makes it a
 * scroll container in both directions and so holds a sticky header in place
 * instead of the page's. `frameClassName` sizes that container.
 */
function Table({
  className,
  label,
  scroll = true,
  frameClassName,
  children,
  ...props
}: React.ComponentProps<"table"> & { label: string; scroll?: boolean; frameClassName?: string }) {
  return (
    <div
      data-slot="table-container"
      className={cn("relative w-full", scroll && "overflow-x-auto", frameClassName)}
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom type-body", className)}
        {...props}
      >
        <caption className="sr-only">{label}</caption>
        {children}
      </table>
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead data-slot="table-header" className={cn("[&_tr]:table-rule", className)} {...props} />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn("bg-muted-tint font-medium [&>tr]:last:border-b-0", className)}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "table-rule transition-colors hover:bg-muted-tint has-aria-expanded:bg-muted-tint data-[state=selected]:bg-selected",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-3 text-left align-middle type-caption font-medium whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "px-3 py-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  );
}

export { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow };
