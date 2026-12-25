"use client";

import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { cva, type VariantProps } from "class-variance-authority";
import { unavailableProps } from "@/components/ui/unavailable";
import { cn } from "@/lib/utils";

const toggleVariants = cva(
  "group/toggle inline-flex items-center justify-center gap-1 rounded-control type-body-strong whitespace-nowrap transition-[color,background-color] outline-none hover:bg-muted hover:text-foreground focus-visible:focus-ring focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-invalid:focus-ring aria-invalid:ring-destructive-ring data-pressed:bg-primary data-pressed:text-primary-foreground data-pressed:hover:bg-primary-hover data-pressed:hover:text-primary-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "bg-secondary hover:bg-secondary-hover",
        // One of a few in one track (`ToggleGroup`), raised once chosen and written in full strength.
        segment:
          "min-w-fit flex-1 shrink rounded-item text-muted-foreground hover:bg-transparent data-pressed:bg-background data-pressed:text-foreground data-pressed:shadow-raised data-pressed:hover:bg-background data-pressed:hover:text-foreground dark:data-pressed:bg-secondary-hover dark:data-pressed:hover:bg-secondary-hover",
      },
      size: {
        default:
          "h-(--size-input) min-w-(--size-input) px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        sm: "h-(--size-input-sm) min-w-(--size-input-sm) px-2 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1",
        lg: "h-12 min-w-12 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
      },
    },
    compoundVariants: [
      { variant: "segment", size: ["default", "sm", "lg"], class: "h-full min-w-fit px-2" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

/**
 * Base UI's toggle, a button pressed or not (`data-pressed`), unavailable as
 * `Button` is: `disabled` renders as `aria-disabled` and leaves it focusable
 * (`unavailableProps()`), since the primitive's own `disabled` is the
 * browser's. Sized as the controls are, focus ring at full strength.
 */
function Toggle({
  className,
  variant = "default",
  size = "default",
  disabled = false,
  onClick,
  onPointerDown,
  onKeyDown,
  ...props
}: Omit<TogglePrimitive.Props, "disabled"> & { disabled?: boolean } & VariantProps<
    typeof toggleVariants
  >) {
  return (
    <TogglePrimitive
      {...unavailableProps(disabled, { onClick, onPointerDown, onKeyDown })}
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Toggle, toggleVariants };
