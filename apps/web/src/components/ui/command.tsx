"use client";

import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Search } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A command palette, as Base UI composes one: its autocomplete, always open, in a dialog. The focus
 * stays in the field; the arrows, Home and End move the highlight, Enter chooses what it is on.
 * The registry's own is built on `cmdk`, which the kit no longer carries.
 */
function CommandDialog({
  label,
  finalFocus,
  children,
  ...props
}: DialogPrimitive.Root.Props &
  Pick<DialogPrimitive.Popup.Props, "finalFocus" | "children"> & {
    /** What it is called for a screen reader: it draws no title. */
    label: string;
  }) {
  return (
    <DialogPrimitive.Root data-slot="command-dialog" {...props}>
      <DialogPrimitive.Portal>
        {/* Nothing dimmed: what a choice leads to is what lies under it. */}
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50" />
        <DialogPrimitive.Popup
          data-slot="command"
          aria-label={label}
          finalFocus={finalFocus}
          // Placed at once, with no motion: a shortcut opened it.
          className="fixed inset-x-4 top-1/8 z-50 mx-auto flex max-h-3/4 max-w-xl flex-col gap-2 rounded-window modal-surface p-2 type-body outline-none"
        >
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** What is typed and what answers it, which the caller finds: nothing is filtered here. */
function Command<T>({
  groups,
  typed,
  onType,
  children,
}: {
  groups: readonly { readonly items: readonly T[] }[];
  typed: string;
  onType: (typed: string) => void;
  children: React.ReactNode;
}) {
  return (
    <Autocomplete.Root
      open
      inline
      mode="none"
      autoHighlight="always"
      keepHighlight
      items={groups}
      value={typed}
      onValueChange={onType}
    >
      {children}
    </Autocomplete.Root>
  );
}

/** Its field, plain: the window is its frame, and the highlight says where the keys go. */
function CommandInput({ label, ...props }: Autocomplete.Input.Props & { label: string }) {
  return (
    <div className="relative shrink-0">
      <Search
        aria-hidden
        className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground"
      />
      <Autocomplete.Input
        data-slot="command-input"
        aria-label={label}
        placeholder={label}
        className="h-(--size-input) w-full bg-transparent ps-10 pe-3 outline-none placeholder:text-muted-foreground"
        {...props}
      />
    </div>
  );
}

/** The groups that answer, scrolled under the field. */
function CommandList({ className, ...props }: Autocomplete.List.Props) {
  return (
    <Autocomplete.List
      data-slot="command-list"
      className={cn(
        "min-h-0 scroll-py-2 overflow-y-auto overscroll-contain empty:hidden",
        className,
      )}
      {...props}
    />
  );
}

/** One group under its name, set apart from the next by a step of space. */
function CommandGroup<T>({
  label,
  items,
  children,
}: {
  label: string;
  items: readonly T[];
  children: (item: T) => React.ReactNode;
}) {
  return (
    <Autocomplete.Group items={items} className="not-first:mt-2">
      <Autocomplete.GroupLabel className="px-3 py-1 type-caption text-muted-foreground">
        {label}
      </Autocomplete.GroupLabel>
      <Autocomplete.Collection>{children}</Autocomplete.Collection>
    </Autocomplete.Group>
  );
}

/**
 * A choice, highlighted under the pointer or by the arrows, which outline it too: the focus itself
 * stays in the field. `onSelect` by a click or by Enter.
 */
function CommandItem({
  className,
  onSelect,
  ...props
}: Omit<Autocomplete.Item.Props, "onClick"> & { onSelect: () => void }) {
  return (
    <Autocomplete.Item
      data-slot="command-item"
      className={cn(
        "flex min-h-(--size-input) cursor-default items-center gap-3 rounded-control px-3 outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground not-hover:data-highlighted:focus-outline not-hover:data-highlighted:-outline-offset-2 not-hover:data-highlighted:outline-ring [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
        className,
      )}
      onClick={onSelect}
      {...props}
    />
  );
}

export { Command, CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList };
