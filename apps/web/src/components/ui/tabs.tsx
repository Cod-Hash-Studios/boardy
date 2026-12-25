"use client";

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { SEGMENTS } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/**
 * Base UI's tabs: the arrows move between the tabs and show each one's panel
 * as they land (automatic activation), Home and End reach the ends; a
 * `tablist` of `tab`s, each tied to its `tabpanel`. The chosen tab is marked
 * by its colour and by an indicator under it, the one line it draws, which
 * slides to the tab chosen (the owner, 2026-11-27) on `--duration-base` and
 * the curve of a move, by its clip (`tab-indicator`); reduced motion places
 * it at once. A view's tab lives in the URL.
 */
function Tabs({ className, ...props }: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn("flex flex-col gap-(--spacing-form)", className)}
      {...props}
    />
  );
}

/**
 * The row of tabs, no box around it: the tabs part by their spacing. In a panel over a board
 * (`variant="segment"`), one track they share, the chosen one raised in it.
 */
function TabsList({
  className,
  children,
  activateOnFocus = true,
  variant = "line",
  ...props
}: TabsPrimitive.List.Props & { variant?: "line" | "segment" }) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      activateOnFocus={activateOnFocus}
      className={cn(
        "group/tabs-list relative flex items-center",
        variant === "segment" ? SEGMENTS : "w-fit max-w-full gap-4 overflow-x-auto",
        className,
      )}
      {...props}
    >
      {children}
      {variant === "line" ? (
        <TabsPrimitive.Indicator
          data-slot="tabs-indicator"
          className="absolute bottom-0 left-0 tab-indicator w-full bg-primary transition-[clip-path] duration-(--duration-base) ease-in-out"
        />
      ) : null}
    </TabsPrimitive.List>
  );
}

/** A tab, `--size-input-sm` high: muted, then the text's colour under the pointer and once chosen. */
function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex h-(--size-input-sm) shrink-0 items-center gap-2 rounded-item type-label whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:text-foreground focus-visible:focus-ring focus-visible:ring-ring data-active:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-[variant=segment]/tabs-list:h-full group-data-[variant=segment]/tabs-list:flex-1 group-data-[variant=segment]/tabs-list:justify-center group-data-[variant=segment]/tabs-list:px-1 group-data-[variant=segment]/tabs-list:data-active:bg-background group-data-[variant=segment]/tabs-list:data-active:shadow-raised dark:group-data-[variant=segment]/tabs-list:data-active:bg-secondary-hover",
        className,
      )}
      {...props}
    />
  );
}

/** A tab's panel, shown at once: nothing moves but the indicator. */
function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn("outline-none focus-visible:focus-ring focus-visible:ring-ring", className)}
      {...props}
    />
  );
}

export { Tabs, TabsContent, TabsList, TabsTrigger };
