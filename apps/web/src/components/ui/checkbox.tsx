"use client";

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { CheckIcon, MinusIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Base UI's checkbox. Unavailable, it is `readOnly` and `aria-disabled`,
 * never the browser's `disabled`: it stays focusable, as `Button` does, and
 * a click or Space leaves it as it was. Hit through `touch-target`, focus
 * ring at full strength. `checked="indeterminate"`, a "select all" over a
 * part of the rows, is filled as checked is and draws a dash.
 */
function Checkbox({
  className,
  checked,
  disabled = false,
  ...props
}: Omit<CheckboxPrimitive.Root.Props, "checked" | "indeterminate" | "disabled" | "readOnly"> & {
  checked?: boolean | "indeterminate";
  disabled?: boolean;
}) {
  const mixed = checked === "indeterminate";
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      checked={mixed ? false : checked}
      indeterminate={mixed}
      readOnly={disabled}
      aria-disabled={disabled || undefined}
      className={cn(
        "peer relative flex size-4 shrink-0 items-center justify-center rounded-xs control-edge border-input bg-input-fill transition-[color,background-color] outline-none group-has-aria-disabled/field:opacity-50 group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-filled:border-input touch-target focus-visible:border-ring focus-visible:focus-ring focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:focus-ring aria-invalid:ring-destructive-ring aria-invalid:aria-checked:border-primary dark:aria-invalid:border-destructive-text data-filled:border-primary data-filled:bg-primary data-filled:text-primary-foreground group-has-[:focus-visible]/field-label:data-filled:border-primary dark:data-filled:bg-primary",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current duration-(--duration-fast) ease-out animate-in fade-in-0 zoom-in-75 [&>svg]:size-3"
      >
        {mixed ? <MinusIcon /> : <CheckIcon />}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
