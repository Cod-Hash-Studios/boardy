"use client";

import { useEffect, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import type { BoardControls } from "../canvas/board-controls";
import { type ActedOn, type PageSends, useActsOn } from "./board-acts";
import type { ScreenActs } from "./screen-actions";

/**
 * The board's own menu on a press of the secondary button (BRD-52): what is done with the objects
 * pressed, with a screen (BRD-53), or, on the bare page, with the page. Each entry names its
 * shortcut.
 */
export function BoardContextMenu({
  engine,
  acts,
  sends,
}: {
  engine: ActedOn & Pick<BoardControls, "onMenu" | "focus">;
  acts: ScreenActs;
  sends: PageSends;
}) {
  const [open, setOpen] = useState(false);
  // Kept as it closes: what fades out is what was open, where it was.
  const [pressed, setPressed] = useState<{
    anchor: { getBoundingClientRect: () => DOMRect };
    ids: readonly string[];
  } | null>(null);
  const actsOn = useActsOn(engine, acts, sends);
  const choose = (run: () => void) => {
    run();
    setOpen(false);
    engine.focus();
  };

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
            {group.map((act) =>
              "among" in act ? (
                <DropdownMenuSub key={act.id}>
                  <DropdownMenuSubTrigger>{act.label}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-w-64">
                    {act.among.map(({ name, act: one }) => (
                      <DropdownMenuItem key={one.id} onSelect={() => choose(one.run)}>
                        <span className="min-w-0 truncate">{name}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : (
                <DropdownMenuItem
                  key={act.id}
                  variant={act.destructive ? "destructive" : "default"}
                  onSelect={() => choose(act.run)}
                >
                  {act.label}
                  {act.keys ? <DropdownMenuShortcut>{act.keys}</DropdownMenuShortcut> : null}
                </DropdownMenuItem>
              ),
            )}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
