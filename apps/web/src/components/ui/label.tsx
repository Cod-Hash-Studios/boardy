import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A field's label: the native element, which focuses its control on a click
 * (`htmlFor`), as every control here is a native one or names its own label.
 * No primitive: Base UI's labels belong to its `Field`, whose wiring
 * `FormField` already holds (its ids, `aria-describedby`, `aria-invalid`).
 */
function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: its caller names the control, by `htmlFor` or by nesting it.
    <label
      data-slot="label"
      className={cn(
        "flex items-center gap-2 type-label select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
