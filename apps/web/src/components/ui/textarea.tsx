import type * as React from "react";
import { FIELD_SURFACE } from "@/components/ui/field-surface";
import { cn } from "@/lib/utils";

/**
 * A text area that grows with what is typed (`field-sizing: content`)
 * between three lines and ten, then scrolls; where the browser lacks
 * `field-sizing`, it keeps its rows (`rows`, 3 by default) and scrolls.
 */
function Textarea({ className, rows = 3, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      rows={rows}
      data-slot="textarea"
      className={cn(
        FIELD_SURFACE,
        "flex field-sizing-content min-h-20 max-h-60 w-full resize-none overflow-y-auto px-3 py-2 text-base placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
