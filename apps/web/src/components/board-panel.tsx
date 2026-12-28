import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * What stands over a board, along one of its edges: the one frame of every panel, so one opened in
 * another's place moves nothing. On the left it takes the window's height; on the right it is as tall
 * as what it holds, then scrolls. Over the tools' bar where the window leaves both their room.
 */
export function BoardPanel({
  side = "end",
  wide = false,
  className,
  ...props
}: ComponentProps<"section"> & {
  side?: "start" | "end";
  /** A panel of pictures: wider, rounder, and grown from the button that opens it (`growFrom()`), into which
   *  it goes back while `data-leaving`. */
  wide?: boolean;
}) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute top-17 bottom-20 z-10 flex items-start",
        !wide && "xl:bottom-3",
        side === "end" ? "end-3" : "start-3",
      )}
    >
      <section
        data-slot="board-panel"
        className={cn(
          "quiet-fields pointer-events-auto flex max-h-full flex-col panel-surface p-4",
          wide
            ? "h-full w-100 gap-3 overflow-hidden rounded-window duration-(--duration-base) ease-out fill-mode-forwards animate-in fade-in-0 zoom-in-80 data-leaving:animate-out data-leaving:duration-(--duration-fast) data-leaving:ease-in data-leaving:fade-out-0 data-leaving:zoom-out-80"
            : "w-72 gap-4 overflow-y-auto overscroll-contain rounded-surface duration-(--duration-fast) ease-out animate-in fade-in-0",
          !wide && (side === "end" ? "slide-in-from-right-2" : "h-full slide-in-from-left-2"),
          className,
        )}
        {...props}
      />
    </div>
  );
}
