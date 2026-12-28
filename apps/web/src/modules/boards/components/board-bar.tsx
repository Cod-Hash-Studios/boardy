"use client";

import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import type { BoardAct } from "./board-acts";

/** An act the bar shows as a button, with what it is at: a panel open, a mode on, how many wait. */
export interface BarAct extends BoardAct {
  /** Whether the panel it opens is open; none for an act that opens none. */
  isOpen?: boolean;
  /** Whether the mode it turns on is on; none for an act that has none. */
  isOn?: boolean;
  count?: number;
}

/** One of the bar's own acts, an icon that names itself. */
export function BarButton({ act, side = "bottom" }: { act: BarAct; side?: "top" | "bottom" }) {
  const { label, icon: Icon, keys, isOpen, isOn, count = 0, run } = act;
  return (
    <Hint label={label} side={side} {...(keys ? { shortcut: keys } : {})}>
      <Button
        variant={isOn ? "default" : isOpen ? "secondary" : "ghost"}
        size={count > 0 ? "sm" : "icon-sm"}
        aria-pressed={isOn}
        aria-expanded={isOpen}
        aria-keyshortcuts={keys?.toLowerCase()}
        onClick={run}
      >
        <Icon aria-hidden />
        {count > 0 ? <span>{count}</span> : null}
      </Button>
    </Hint>
  );
}

/** A square of its own beside the bars, that opens what stands at the window's left. */
export function SideButton({ act: { id, label, icon: Icon, keys, isOpen, run } }: { act: BarAct }) {
  return (
    <Hint label={label} side="bottom" {...(keys ? { shortcut: keys } : {})}>
      <button
        type="button"
        data-opens={id}
        aria-expanded={isOpen}
        onClick={run}
        className="grid size-11 shrink-0 place-items-center rounded-surface board-surface outline-none transition-[background-color,scale] duration-(--duration-fast) ease-out hover:bg-muted focus-visible:focus-ring focus-visible:ring-ring active:scale-press aria-expanded:text-info-text"
      >
        <Icon aria-hidden className="size-5" />
      </button>
    </Hint>
  );
}
