import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A polite status, mounted from the first render. A region mounted with its text, or hidden
 * with `display: none`, is announced by some screen readers and not others.
 */
export function LiveRegion({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div role="status" className={cn("empty:sr-only", className)}>
      {children}
    </div>
  );
}
