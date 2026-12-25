"use client";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils";
import { COLLISION_PADDING } from "./overlay";

/**
 * Base UI's menu: Enter, Space and ArrowDown open it on its first entry,
 * ArrowUp on its last; the arrows, Home, End and typeahead move; ArrowRight
 * opens a submenu and ArrowLeft closes it; Escape gives the focus back to
 * the trigger. Its groups part by spacing, never a separator.
 */
function DropdownMenu({ ...props }: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function DropdownMenuPortal({ ...props }: MenuPrimitive.Portal.Props) {
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />;
}

/** The button that opens it, its own or the caller's element through `render`. */
function DropdownMenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

/**
 * The list, from its trigger (`--transform-origin`), a fade and a scale from
 * 0.95 on `--duration-base`, leaving faster on the exit curve; its height
 * bound by the room left, its width at least its trigger's. One with no trigger
 * is placed by `anchor`.
 */
function DropdownMenuContent({
  anchor,
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  className,
  ...props
}: MenuPrimitive.Popup.Props &
  Pick<
    MenuPrimitive.Positioner.Props,
    "anchor" | "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        anchor={anchor}
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        collisionPadding={COLLISION_PADDING}
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          className={cn(
            "z-50 max-h-(--available-height) min-w-(--anchor-width) origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-surface overlay-surface p-2 outline-none data-open:duration-(--duration-base) data-open:ease-out data-closed:duration-(--duration-fast) data-closed:ease-in data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:overflow-hidden data-closed:fade-out-0 data-closed:zoom-out-95",
            className,
          )}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

/** A group of entries, set apart from the next by a step of space. */
function DropdownMenuGroup({ className, ...props }: MenuPrimitive.Group.Props) {
  return (
    <MenuPrimitive.Group
      data-slot="dropdown-menu-group"
      className={cn("not-first:mt-2", className)}
      {...props}
    />
  );
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: MenuPrimitive.GroupLabel.Props & { inset?: boolean }) {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(
        "px-2 py-1 type-caption font-medium text-muted-foreground data-inset:pl-8",
        className,
      )}
      {...props}
    />
  );
}

const ITEM =
  "relative flex min-h-(--size-input-sm) cursor-default items-center gap-4 rounded-item px-2 py-2 type-label text-muted-foreground outline-hidden select-none data-highlighted:bg-accent focus-visible:focus-outline focus-visible:-outline-offset-2 focus-visible:outline-ring data-highlighted:text-foreground data-inset:pl-8 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

/**
 * An entry, `--size-input-sm` high, highlighted on the accent's fill, with the
 * focus outline under the keyboard alone; a destructive one in its text colour, its highlight its
 * tint. `onSelect` runs as it is chosen, by a click or by Enter, and the menu
 * closes; a page to go to is a `Link` through `render`, never the router.
 * `onClick` is refused by the type, so no handler of a caller replaces
 * `onSelect` unseen by the fact that reads it.
 */
function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  onSelect,
  ...props
}: Omit<MenuPrimitive.Item.Props, "onClick"> & {
  inset?: boolean;
  variant?: "default" | "destructive";
  /** What choosing it does: a click, Enter or Space. */
  onSelect?: () => void;
}) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "group/dropdown-menu-item",
        ITEM,
        "not-data-[variant=destructive]:data-highlighted:**:text-accent-foreground data-[variant=destructive]:text-destructive-text data-[variant=destructive]:data-highlighted:bg-destructive-tint data-[variant=destructive]:data-highlighted:text-destructive-text data-[variant=destructive]:*:[svg]:text-destructive-text",
        className,
      )}
      onClick={onSelect}
      {...props}
    />
  );
}

function DropdownMenuCheckboxItem({
  className,
  children,
  inset,
  closeOnClick = true,
  ...props
}: Omit<MenuPrimitive.CheckboxItem.Props, "onClick"> & { inset?: boolean }) {
  return (
    <MenuPrimitive.CheckboxItem
      closeOnClick={closeOnClick}
      data-slot="dropdown-menu-checkbox-item"
      data-inset={inset}
      className={cn(ITEM, "pr-8", className)}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <MenuPrimitive.CheckboxItemIndicator>
          <CheckIcon />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  );
}

function DropdownMenuRadioGroup({
  onValueChange,
  ...props
}: Omit<MenuPrimitive.RadioGroup.Props, "onValueChange"> & {
  onValueChange?: (value: string) => void;
}) {
  return (
    <MenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      onValueChange={(value) => onValueChange?.(String(value))}
      {...props}
    />
  );
}

/**
 * One of an exclusive choice, announced checked when it is the current one.
 * Choosing it closes the menu, as an entry does: Base UI keeps a radio or a
 * check entry's menu open unless told, and a theme or a language chosen from
 * the header's menu is a choice made.
 */
function DropdownMenuRadioItem({
  className,
  children,
  inset,
  closeOnClick = true,
  ...props
}: Omit<MenuPrimitive.RadioItem.Props, "onClick"> & { inset?: boolean }) {
  return (
    <MenuPrimitive.RadioItem
      closeOnClick={closeOnClick}
      data-slot="dropdown-menu-radio-item"
      data-inset={inset}
      className={cn(ITEM, "pr-8", className)}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "ml-auto type-caption tracking-widest text-muted-foreground group-data-highlighted/dropdown-menu-item:text-accent-foreground",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuSub({ ...props }: MenuPrimitive.SubmenuRoot.Props) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />;
}

/** An entry that opens a submenu, by ArrowRight, a click, or a pause under the pointer. */
function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props & { inset?: boolean }) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        ITEM,
        "data-popup-open:bg-accent data-popup-open:text-accent-foreground",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

/** A submenu, beside the entry that opened it. */
function DropdownMenuSubContent({
  className,
  sideOffset = 0,
  alignOffset = -4,
  ...props
}: React.ComponentProps<typeof DropdownMenuContent>) {
  return (
    <DropdownMenuContent
      data-slot="dropdown-menu-sub-content"
      side="right"
      align="start"
      sideOffset={sideOffset}
      alignOffset={alignOffset}
      className={cn("min-w-32", className)}
      {...props}
    />
  );
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
};
