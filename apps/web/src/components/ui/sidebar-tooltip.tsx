"use client";

import type * as React from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** What a sidebar's button says in its tooltip once the sidebar is folded. */
export type SidebarTooltipContent = React.ComponentProps<typeof TooltipContent>;

/**
 * A sidebar button's tooltip, its name once the sidebar is folded to its
 * icons: in a module of its own, which `SidebarMenuButton` loads only for a
 * button given one, so a page whose sidebar names none loads no tooltip.
 */
export function SidebarTooltip({
  button,
  hidden,
  content,
}: {
  button: React.ReactElement;
  hidden: boolean;
  content: SidebarTooltipContent;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="right" align="center" hidden={hidden} {...content} />
    </Tooltip>
  );
}
