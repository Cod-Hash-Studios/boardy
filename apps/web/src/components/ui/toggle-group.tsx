"use client";

import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group";
import type { VariantProps } from "class-variance-authority";
import * as React from "react";
import { Toggle, type toggleVariants } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";

/** The track of a few choices, a toggle group's or a list of tabs' (`ui/tabs.tsx`). */
export const SEGMENTS = "h-(--size-input-sm) w-full gap-0 rounded-control bg-input-fill p-0.75";

const ToggleGroupContext = React.createContext<VariantProps<typeof toggleVariants>>({
  size: "default",
  variant: "default",
});

type Choice =
  | {
      type: "single";
      value?: string;
      defaultValue?: string;
      onValueChange?: (value: string) => void;
    }
  | {
      type: "multiple";
      value?: string[];
      defaultValue?: string[];
      onValueChange?: (value: string[]) => void;
    };

/**
 * Base UI's toggle group, its toggles one choice (`type="single"`, a value,
 * `""` when none) or several (`type="multiple"`, a list). The arrows move
 * between its toggles. Never unavailable as a whole: its toggles are, one by
 * one (`ToggleGroupItem`), each staying focusable. Its gap the stack's, but
 * for `variant="segment"`: a few short words in one track, of one width each,
 * for a choice always made, in a panel or above what it changes.
 */
function ToggleGroup({
  className,
  variant,
  size,
  orientation = "horizontal",
  children,
  type,
  value,
  defaultValue,
  onValueChange,
  ...props
}: Omit<
  ToggleGroupPrimitive.Props<string>,
  "disabled" | "value" | "defaultValue" | "onValueChange" | "multiple"
> &
  Choice &
  VariantProps<typeof toggleVariants>) {
  const list = (choice: string | string[] | undefined) =>
    choice === undefined ? undefined : Array.isArray(choice) ? choice : choice ? [choice] : [];
  return (
    <ToggleGroupPrimitive
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      orientation={orientation}
      multiple={type === "multiple"}
      value={list(value)}
      defaultValue={list(defaultValue)}
      onValueChange={(next) => {
        if (type === "multiple") onValueChange?.(next);
        else onValueChange?.(next[0] ?? "");
      }}
      className={cn(
        "group/toggle-group flex w-fit flex-row items-center gap-2 rounded-control data-[orientation=vertical]:flex-col data-[orientation=vertical]:items-stretch",
        variant === "segment" && SEGMENTS,
        className,
      )}
      {...props}
      disabled={false}
    >
      <ToggleGroupContext.Provider value={{ variant, size }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive>
  );
}

/** A toggle of the group, unavailable as `Toggle` is, and kept in the arrows' reach. */
function ToggleGroupItem({
  className,
  variant = "default",
  size = "default",
  value,
  ...props
}: React.ComponentProps<typeof Toggle> & { value: string }) {
  const context = React.useContext(ToggleGroupContext);
  return (
    <Toggle
      data-slot="toggle-group-item"
      value={value}
      variant={context.variant || variant}
      size={context.size || size}
      className={cn("shrink-0 focus:z-10 focus-visible:z-10", className)}
      {...props}
    />
  );
}

export { ToggleGroup, ToggleGroupItem };
