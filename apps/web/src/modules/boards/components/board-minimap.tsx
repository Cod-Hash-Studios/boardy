"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { loadable } from "@/lib/loadable";
import type { MinimapProps } from "./minimap-popover";

/** The map, with the kit's popover, loaded as it is first opened: its button stands meanwhile. */
const MinimapPopover = loadable(
  () => import("./minimap-popover").then((m) => m.MinimapPopover),
  Opener,
);

/** Beside the zoom, the page in small, where the view is grabbed and moved (BRD-64). */
export function BoardMinimap(props: MinimapProps) {
  const [asked, setAsked] = useState(props.open);
  if (props.open && !asked) setAsked(true);
  return asked ? <MinimapPopover {...props} /> : <Opener {...props} />;
}

function Opener({ act, open, onOpenChange }: MinimapProps) {
  return (
    <Hint label={act.label} side="bottom">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        <act.icon aria-hidden />
      </Button>
    </Hint>
  );
}
