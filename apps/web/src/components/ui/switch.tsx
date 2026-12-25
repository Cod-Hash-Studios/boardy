"use client";

import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cn } from "@/lib/utils";

/**
 * Base UI's switch. Unavailable, it is `readOnly` and `aria-disabled`, never
 * the browser's `disabled`: it stays focusable, as `Button` does. Its track
 * on the grid, its thumb a 4px step inside it, moved by a `translate` on
 * `ease-in-out`; hit through `touch-target`, focus ring at full strength.
 */
function Switch({
  className,
  disabled = false,
  size = "default",
  ...props
}: Omit<SwitchPrimitive.Root.Props, "disabled" | "readOnly"> & {
  disabled?: boolean;
  size?: "sm" | "default";
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      readOnly={disabled}
      aria-disabled={disabled || undefined}
      className={cn(
        "peer group/switch relative inline-flex shrink-0 items-center rounded-full control-edge border-transparent p-px transition-[color,background-color] outline-none group-has-[:focus-visible]/field-label:border-transparent group-has-[:focus-visible]/field-label:ring-0 touch-target focus-visible:border-ring focus-visible:focus-ring focus-visible:ring-ring aria-invalid:border-destructive aria-invalid:focus-ring aria-invalid:ring-destructive-ring data-[size=default]:h-5 data-[size=default]:w-8 data-[size=sm]:h-4 data-[size=sm]:w-6 dark:aria-invalid:border-destructive-text data-checked:bg-primary data-unchecked:bg-input dark:data-unchecked:bg-input aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block rounded-full bg-background ring-0 transition-transform ease-in-out group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 group-data-[size=default]/switch:data-checked:translate-x-3 group-data-[size=sm]/switch:data-checked:translate-x-2 dark:data-checked:bg-primary-foreground data-unchecked:translate-x-0 dark:data-unchecked:bg-foreground"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
