"use client";

import { useEffect, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuShortcut,
} from "@/components/ui/dropdown-menu";
import type { BoardControls } from "../canvas/board-controls";
import { type ActedOn, useActsOn } from "./board-acts";
import type { ScreenActs } from "./screen-actions";

/**
 * The board's own menu on a press of the secondary button (BRD-52): what is done with the objects
 * pressed, with a screen (BRD-53), or, on the bare page, with the page. Each entry names its
 * shortcut.
 */
export function BoardContextMenu({
  engine,
  acts,
}: {
  engine: ActedOn & Pick<BoardControls, "onMenu" | "focus">;
  acts: ScreenActs;
}) {
  const [open, setOpen] = useState(false);
  // Kept as it closes: what fades out is what was open, where it was.
  const [pressed, setPressed] = useState<{
    anchor: { getBoundingClientRect: () => DOMRect };
    ids: readonly string[];
  } | null>(null);
  const actsOn = useActsOn(engine, acts);

  useEffect(
    () =>
      engine.onMenu(({ x, y }, ids) => {
        setPressed({ anchor: { getBoundingClientRect: () => new DOMRect(x, y) }, ids });
        setOpen(true);
      }),
    [engine],
  );

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuContent
        anchor={pressed?.anchor}
        align="start"
        side="bottom"
        sideOffset={2}
        className="min-w-56"
      >
        {actsOn(pressed?.ids ?? []).map((group) => (
          <DropdownMenuGroup key={group[0]?.id}>
            {group.map(({ id, label, keys, destructive, run }) => (
              <DropdownMenuItem
                key={id}
                variant={destructive ? "destructive" : "default"}
                onSelect={() => {
                  run();
                  setOpen(false);
                  engine.focus();
                }}
              >
                {label}
                {keys ? <DropdownMenuShortcut>{keys}</DropdownMenuShortcut> : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
