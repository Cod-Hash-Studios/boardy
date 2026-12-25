import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * What stands over a board, along one of its edges: the one frame of every panel, so one opened in
 * another's place moves nothing. On the left it takes the window's height; on the right it is as tall
 * as what it holds, then scrolls. Over the tools' bar where the window leaves both their room.
 */
export function BoardPanel({
  side = "end",
  className,
  ...props
}: ComponentProps<"section"> & { side?: "start" | "end" }) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute top-17 bottom-20 z-10 flex items-start xl:bottom-3",
        side === "end" ? "end-3" : "start-3",
      )}
    >
      <section
        data-slot="board-panel"
        className={cn(
          "quiet-fields pointer-events-auto flex max-h-full w-72 flex-col gap-4 overflow-y-auto overscroll-contain rounded-surface panel-surface p-4 duration-(--duration-fast) ease-out animate-in fade-in-0",
          side === "end" ? "slide-in-from-right-2" : "h-full slide-in-from-left-2",
          className,
        )}
        {...props}
      />
    </div>
  );
}
