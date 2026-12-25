"use client";

import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import type * as React from "react";
import { cn } from "@/lib/utils";
import { COLLISION_PADDING } from "./overlay";

/**
 * One delay for every tooltip of the page: 400ms under the pointer before the
 * first, then none for the next while one was shown in the last 400ms
 * (`timeout`), so a row of icon buttons reads at once once the person is
 * looking. A keyboard focus shows it at once.
 */
function TooltipProvider({ delay = 400, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delay={delay} {...props} />;
}

function Tooltip({ ...props }: TooltipPrimitive.Root.Props) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

/** The control it names: a `<button>` of its own, or the caller's element through `render`. */
function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

/**
 * A name or a shortcut, never the one carrier of information: what it
 * describes has its own label. Inverted (`bg-foreground`), the one overlay
 * with no edge and no arrow; it fades and grows from 0.95 out of its trigger
 * on `--duration-fast`, and leaves at once.
 */
function TooltipContent({
  className,
  side = "top",
  sideOffset = 6,
  align = "center",
  alignOffset = 0,
  hidden,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<TooltipPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">) {
  if (hidden) return null;
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        collisionPadding={COLLISION_PADDING}
        className="isolate z-50"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            "z-50 inline-flex w-fit max-w-xs origin-(--transform-origin) items-center gap-2 rounded-item bg-foreground px-2 py-1 type-caption text-background shadow-overlay duration-(--duration-fast) ease-out data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-instant:animate-none",
            className,
          )}
          {...props}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

/**
 * An icon's name, the one way a control drawn as an icon alone is written
 * outside the kit: it names the control for a screen reader (`aria-label`)
 * and shows the same name, with its shortcut when it has one, under the
 * pointer after the provider's delay and at once on a keyboard focus.
 * `children` is the control, a `Button`, a `Link` or a menu's trigger, given
 * no `aria-label` of its own.
 */
function Hint({
  label,
  shortcut,
  side = "top",
  children,
}: {
  label: string;
  /** As the person types it on this platform: `⌘K`, `V`, `Shift+R`. */
  shortcut?: string;
  side?: TooltipPrimitive.Positioner.Props["side"];
  children: React.ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} aria-label={label} />
      <TooltipContent side={side}>
        <span>{label}</span>
        {shortcut ? <kbd className="font-sans text-background opacity-60">{shortcut}</kbd> : null}
      </TooltipContent>
    </Tooltip>
  );
}

export { Hint, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
