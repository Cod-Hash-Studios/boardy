import { Loader2Icon } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A wait of unknown shape. Decorative, unlike upstream's English "Loading":
 * what is busy says so itself, a button by `aria-busy`, a toast by its text.
 */
function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <Loader2Icon
      data-slot="spinner"
      aria-hidden="true"
      className={cn("size-4 animate-spin motion-reduce:animate-pulse", className)}
      {...props}
    />
  );
}

export { Spinner };
